#!/bin/bash
# Cloudways post-receive hook, shared by every site and environment. deploy.sh
# pushes a packaged commit; this installs its WordPress folder into the webroot.
#
# Install with `bash _build/deploy.sh install-hook <target>`, which copies this
# file to <git dir>/hooks/post-receive and writes its settings to
# <git dir>/deploy-hook.env:
#   DEPLOY_WEBROOT                  directory to install into (required)
#   DEPLOY_BRANCH                   branch to install (default master)
#   DEPLOY_WORDPRESS_FOLDER         folder in the repo holding WordPress ("" = repo root)
#   DEPLOY_PROTECTED_REGEX          paths never deleted
#   DEPLOY_FORBIDDEN_PAYLOAD_REGEX  paths that make the hook refuse the payload
# deploy.sh refuses to deploy when either installed file differs from the repo.
#
# Writes the payload files that differ from the server, and removes files
# deleted since the last commit this hook installed in full (recorded in
# <git dir>/deploy-installed-rev), except protected paths, so a push Git
# accepted but the hook refused doesn't hide its deletions from the next one.
# Git can't refuse a push here, so a failed install must not leave the webroot
# half updated: the hook checks it can write in every folder it changes, copies
# every file it replaces or removes into <git dir>/deploy-rollback/, and puts
# them back if the install fails. An install killed partway is rolled back by
# the next one first. Hooks take <git dir>/deploy.lock in turn, and one whose
# commit is no longer the branch tip by then installs nothing.
# Files that were never deployed from git (plugins installed on the server,
# uploads, wp-config.php) are never touched.
# Prints "DEPLOY_OK <rev>" only when everything succeeded; deploy.sh checks for it.
set -uo pipefail

ZERO_REV="0000000000000000000000000000000000000000"
GIT_DIR="$(cd "${GIT_DIR:-.}" && pwd)"
CONFIG="$GIT_DIR/deploy-hook.env"

# Read KEY=VALUE settings without evaluating them; values already set win.
if [ -f "$CONFIG" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in '' | '#'*) continue ;; esac
    key="${line%%=*}"
    case "$key" in DEPLOY_[A-Z_]*) ;; *) continue ;; esac
    [ -z "${!key+x}" ] || continue
    export "$key=${line#*=}"
  done <"$CONFIG"
fi

TARGET="${DEPLOY_WEBROOT:-}"
BRANCH="${DEPLOY_BRANCH:-master}"
WORDPRESS_FOLDER="${DEPLOY_WORDPRESS_FOLDER:-}"
PROTECTED_REGEX="${DEPLOY_PROTECTED_REGEX:-^(wp-config\.php|\.htaccess)$|^wp-content/uploads/}"
FORBIDDEN_REGEX="${DEPLOY_FORBIDDEN_PAYLOAD_REGEX:-(^|/)\.env(\.[^/]*)?$|(^|/)wp-config\.php$|^wp-content/uploads/}"
# Example .env files that hold no values (a plugin's .env.example) are allowed.
ENV_TEMPLATE_REGEX='(^|/)\.env\.(example|sample|dist|template)$'
INSTALLED_FILE="$GIT_DIR/deploy-installed-rev"
ATTEMPTED_FILE="$GIT_DIR/deploy-attempted-revs"
ROLLBACK_DIR="$GIT_DIR/deploy-rollback"
LOCK_FILE="$GIT_DIR/deploy.lock"
LOCK_WAIT="${DEPLOY_LOCK_WAIT:-600}"

# True when $1 makes the hook refuse the payload. An example .env file is exempt
# from the .env rule only: it is checked again under a neutral name in its
# folder, so the uploads rule and custom folder rules still apply.
forbidden_path() {
  local path="$1"
  [[ "$path" =~ $FORBIDDEN_REGEX ]] || return 1
  [[ "$path" =~ $ENV_TEMPLATE_REGEX ]] || return 0
  case "$path" in
    */*) path="${path%/*}/env-template" ;;
    *) path="env-template" ;;
  esac
  [[ "$path" =~ $FORBIDDEN_REGEX ]]
}

# Paths a deploy never deletes, even when the repo stops tracking them.
is_protected() {
  case "$1" in
    /* | *..*) return 0 ;;
    wp-content | wp-content/plugins | wp-content/themes | wp-content/mu-plugins) return 0 ;;
  esac
  [[ "$1" =~ $PROTECTED_REGEX || "$1/" =~ $PROTECTED_REGEX ]]
}

# Remove now-empty parent directories of a deleted file, stopping at protected ones.
prune_empty_dirs() {
  local dir="$1"
  while [ "$dir" != "." ] && ! is_protected "$dir"; do
    rmdir -- "$dir" 2>/dev/null || break
    dir="$(dirname "$dir")"
  done
}

# Read NUL-separated paths from stdin and print the folder each one sits in
# (. for the webroot), NUL-separated: the folders whose entries a change to
# them adds, replaces or removes.
parent_dirs() {
  local path
  while IFS= read -r -d '' path; do
    case "$path" in
      */*) printf '%s\0' "${path%/*}" ;;
      *) printf '.\0' ;;
    esac
  done | sort -zu
}

# Put the webroot back as it was before an install: every path the install
# wrote or removed gets its saved copy back, and paths that didn't exist before
# are removed. $1 is the install's rollback folder. Safe to run again.
rollback() {
  local dir="$1" path failed=0
  [ -f "$dir/paths" ] || return 0
  while IFS= read -r -d '' path; do
    if [ -e "$dir/files/$path" ] || [ -L "$dir/files/$path" ]; then
      if [ -d "$path" ] && [ ! -L "$path" ]; then
        echo "Restoring $path failed: it is a folder now"
        failed=1
        continue
      fi
      # mv would follow a link to a folder and move the copy into it, so a
      # link the install wrote is removed first.
      mkdir -p -- "$(dirname -- "$path")" &&
        cp -P -p -- "$dir/files/$path" "$path.deploy-restore.$$" &&
        { [ ! -L "$path" ] || rm -f -- "$path"; } &&
        mv -f -- "$path.deploy-restore.$$" "$path" ||
        { rm -f -- "$path.deploy-restore.$$"; echo "Restoring $path failed"; failed=1; }
    elif [ -L "$path" ] || { [ -e "$path" ] && [ ! -d "$path" ]; }; then
      if rm -f -- "$path"; then
        prune_empty_dirs "$(dirname -- "$path")"
      else
        echo "Removing $path failed"
        failed=1
      fi
    fi
  done <"$dir/paths"
  return "$failed"
}

# Roll back installs that stopped partway (the hook was killed, or a rollback
# failed). Each one listed in deploy-attempted-revs has a rollback folder.
# Entries without one come from hooks before 2.10.0, which kept no copies:
# their files are left in place and listed. Returns 1 when the webroot could
# not be put back, and the install must not go ahead.
recover() {
  local rev installed legacy=""
  [ -s "$ATTEMPTED_FILE" ] || { rm -rf -- "$ROLLBACK_DIR"; return 0; }
  installed="$(installed_rev)"
  while IFS= read -r rev; do
    [ -n "$rev" ] || continue
    # The hook stopped while recording this install as complete.
    [ "$rev" != "$installed" ] || continue
    if [ -f "$ROLLBACK_DIR/$rev/paths" ]; then
      echo "An install of $rev stopped partway; putting back the files it changed"
      rollback "$ROLLBACK_DIR/$rev" || {
        echo "Rolling back $rev failed. Its saved copies are in $ROLLBACK_DIR/$rev."
        return 1
      }
      rm -rf -- "${ROLLBACK_DIR:?}/$rev"
    else
      legacy="$legacy$rev"$'\n'
    fi
  done < <(awk '!seen[$0]++' "$ATTEMPTED_FILE")
  printf '%s' "$legacy" >"$ATTEMPTED_FILE.$$" && mv -f "$ATTEMPTED_FILE.$$" "$ATTEMPTED_FILE" || return 1
  LEGACY_REVS="$legacy"
}

deploy() {
  local oldrev="$1" newrev="$2" prefix="" forbidden path rel work rev
  [ -z "$WORDPRESS_FOLDER" ] || prefix="$WORDPRESS_FOLDER/"

  if [ -z "$TARGET" ]; then
    echo "No DEPLOY_WEBROOT in $CONFIG. Run: bash _build/deploy.sh install-hook <target>"
    return 1
  fi
  cd "$TARGET" || { echo "Cannot cd to $TARGET"; return 1; }
  echo "Current directory: $(pwd)"

  if [ "$oldrev" != "$ZERO_REV" ] && git --git-dir="$GIT_DIR" cat-file -e "$oldrev^{commit}" 2>/dev/null; then
    echo "Files changed:"
    git --git-dir="$GIT_DIR" diff --name-status --no-renames "$oldrev" "$newrev" -- "${prefix:-.}" || return 1
  else
    oldrev=""
    echo "No previous revision to compare; deploying all files and removing none"
  fi

  forbidden="$(git --git-dir="$GIT_DIR" ls-tree -r --name-only "$newrev" -- "${prefix:-.}" |
    while IFS= read -r path; do
      rel="${path#"$prefix"}"
      if forbidden_path "$rel"; then echo "$rel"; fi
    done)"
  if [ -n "$forbidden" ]; then
    echo "Refusing to install: the payload contains protected paths:"
    echo "$forbidden"
    return 1
  fi

  # Put back what an earlier install that stopped partway changed, so this one
  # starts from the last full install.
  LEGACY_REVS=""
  recover || { echo "Refusing to install over a webroot that could not be put back"; return 1; }

  # Under the lock no other hook is running: clear what a killed one left.
  rm -rf -- "$GIT_DIR"/deploy-work.* "$GIT_DIR"/deploy-index.*
  work="$GIT_DIR/deploy-work.$$"
  mkdir "$work" || { echo "Creating $work failed"; return 1; }
  # shellcheck disable=SC2064 # expand now: the subshell's own copy of $work
  trap "rm -rf -- '$work'" EXIT

  # Write the WordPress folder's files into the webroot with git itself, from a
  # temporary index of that folder's own tree, so they land at the webroot however
  # many folders deep it sits in the repo. On Cloudways, wp-content and its plugins
  # and themes folders belong to the application user, not the SSH user this hook
  # runs as. tar sets the mode of every folder in the archive, which only a folder's
  # owner may do, so it failed after writing every file. checkout-index only creates
  # folders that are missing and leaves existing ones alone.
  export GIT_INDEX_FILE="$work/index"
  if ! git --git-dir="$GIT_DIR" read-tree "$newrev${prefix:+:$WORDPRESS_FOLDER}"; then
    echo "Reading $newrev failed"
    return 1
  fi

  # checkout-index -f replaces whatever is in a file's way, deleting a folder of
  # server-only files with it. Refuse the install when a payload file would land on
  # a folder, or a payload folder on a file or a link.
  while IFS= read -r -d '' path; do
    if [ -d "$TARGET/$path" ] && [ ! -L "$TARGET/$path" ]; then
      printf '    %s (a folder on the server)\n' "$path" >>"$work/bad"
    fi
    rel="$path"
    while [ "${rel%/*}" != "$rel" ]; do
      rel="${rel%/*}"
      printf '%s\n' "$rel"
    done >>"$work/dirs"
  done < <(git --git-dir="$GIT_DIR" ls-files -z)
  if [ -s "$work/dirs" ]; then
    sort -u "$work/dirs" | while IFS= read -r rel; do
      if [ -L "$TARGET/$rel" ] || { [ -e "$TARGET/$rel" ] && [ ! -d "$TARGET/$rel" ]; }; then
        printf '    %s/ (a file or link on the server)\n' "$rel"
      fi
    done >>"$work/bad"
  fi
  if [ -s "$work/bad" ]; then
    echo "Refusing to install: payload paths collide with the server's files:"
    cat "$work/bad"
    return 1
  fi

  # The payload files that are missing on the server or differ from it: the
  # only ones this install writes. The refresh hashes each server file once.
  git --git-dir="$GIT_DIR" --work-tree="$TARGET" update-index -q --refresh >/dev/null 2>&1
  git --git-dir="$GIT_DIR" --work-tree="$TARGET" diff-files --name-only -z >"$work/write" ||
    { echo "Comparing $newrev with the webroot failed"; return 1; }

  # Files deleted since the last full install, without protected paths, folders
  # and files already gone.
  if [ -n "$oldrev" ]; then
    git --git-dir="$GIT_DIR" diff -z --name-only --no-renames --diff-filter=D "$oldrev" "$newrev" -- "${prefix:-.}" >"$work/deleted" ||
      { echo "Listing deleted files failed"; return 1; }
  fi
  : >"$work/remove"
  while IFS= read -r -d '' path; do
    rel="${path#"$prefix"}"
    if is_protected "$rel"; then
      echo "Keeping protected path $rel"
    elif [ -d "$rel" ] && [ ! -L "$rel" ]; then
      echo "Keeping $rel (now a directory)"
    elif [ -e "$rel" ] || [ -L "$rel" ]; then
      printf '%s\0' "$rel" >>"$work/remove"
    fi
  done < <(cat "$work/deleted" 2>/dev/null)

  # A hook before 2.10.0 that stopped partway kept no copies, so the files it
  # wrote can't be told from files that were on the server before it. Leave them.
  for rev in $LEGACY_REVS; do
    git --git-dir="$GIT_DIR" cat-file -e "$rev^{commit}" 2>/dev/null || continue
    if [ -n "$oldrev" ]; then
      git --git-dir="$GIT_DIR" diff -z --name-only --no-renames --diff-filter=A "$oldrev" "$rev" -- "${prefix:-.}"
    else
      git --git-dir="$GIT_DIR" ls-tree -z -r --name-only "$rev" -- "${prefix:-.}"
    fi
  done | sort -zu | while IFS= read -r -d '' path; do
    rel="${path#"$prefix"}"
    git --git-dir="$GIT_DIR" cat-file -e "$newrev:$path" 2>/dev/null && continue
    if [ -f "$rel" ] || [ -L "$rel" ]; then
      echo "Keeping $rel: an install before 2.10.0 that stopped partway may have written it, or it was on the server already. Check it, then remove it by hand or with deploy.sh prune."
    fi
  done

  if [ ! -s "$work/write" ] && [ ! -s "$work/remove" ]; then
    echo "The webroot already matches $newrev"
    return 0
  fi

  # Refuse up front when the hook's user can't write in a folder whose entries
  # the install changes (for a new folder, the nearest one that exists), rather
  # than stop partway. Folders above them only need to be passable.
  cat "$work/write" "$work/remove" | parent_dirs | while IFS= read -r -d '' path; do
    while [ ! -e "$path" ] && [ "$path" != . ]; do path="$(dirname -- "$path")"; done
    if [ ! -w "$path" ] || [ ! -x "$path" ]; then printf '    %s/\n' "$path"; fi
  done | sort -u >"$work/unwritable"
  if [ -s "$work/unwritable" ]; then
    echo "Refusing to install: $(id -un 2>/dev/null || echo "this user") can't write in these folders:"
    cat "$work/unwritable"
    return 1
  fi

  # Keep a copy of every server file this install replaces or removes, so a
  # failure puts the webroot back as it was instead of leaving old and new
  # files mixed. Server-only files that a payload file replaces come back too.
  rm -rf -- "${ROLLBACK_DIR:?}/$newrev"
  mkdir -p "$ROLLBACK_DIR/$newrev/files" || { echo "Creating $ROLLBACK_DIR/$newrev failed"; return 1; }
  cat "$work/write" "$work/remove" >"$ROLLBACK_DIR/$newrev/paths"
  while IFS= read -r -d '' path; do
    { [ -e "$path" ] || [ -L "$path" ]; } || continue
    mkdir -p -- "$ROLLBACK_DIR/$newrev/files/$(dirname -- "$path")" &&
      cp -P -p -- "$path" "$ROLLBACK_DIR/$newrev/files/$path" ||
      { echo "Saving a copy of $path failed. Nothing was installed."; rm -rf -- "${ROLLBACK_DIR:?}/$newrev"; return 1; }
  done <"$ROLLBACK_DIR/$newrev/paths"

  # From here on the webroot changes. Note the install, so that if the hook is
  # stopped partway the next one rolls it back first.
  if ! printf '%s\n' "$newrev" >>"$ATTEMPTED_FILE"; then
    rm -rf -- "${ROLLBACK_DIR:?}/$newrev"
    echo "Writing $ATTEMPTED_FILE failed"
    return 1
  fi
  if ! git --git-dir="$GIT_DIR" --work-tree="$TARGET" checkout-index -f -z --stdin <"$work/write"; then
    echo "Extracting $newrev failed"
    undo "$newrev"
    return 1
  fi
  while IFS= read -r -d '' path; do
    if ! rm -f -- "$path"; then
      echo "Removing $path failed"
      undo "$newrev"
      return 1
    fi
    echo "Removed $path"
    prune_empty_dirs "$(dirname -- "$path")"
  done <"$work/remove"
}

# Roll back the install of $1 after it failed. When that works, the webroot is
# as it was and the install is forgotten; otherwise the next install retries.
undo() {
  echo "Putting back the files this install changed"
  if rollback "$ROLLBACK_DIR/$1"; then
    rm -rf -- "${ROLLBACK_DIR:?}/$1"
    rmdir -- "$ROLLBACK_DIR" 2>/dev/null
    grep -vxF -- "$1" "$ATTEMPTED_FILE" >"$ATTEMPTED_FILE.$$"
    mv -f "$ATTEMPTED_FILE.$$" "$ATTEMPTED_FILE"
    [ -s "$ATTEMPTED_FILE" ] || rm -f "$ATTEMPTED_FILE"
    echo "The webroot is back as it was before this install"
  else
    echo "ROLLBACK FAILED: the webroot has files from both commits. The next push retries the rollback first; copies are in $ROLLBACK_DIR/$1."
  fi
}

# Hold the deploy lock until the hook exits: flock where the server has it,
# else a lock folder. deploy.sh prune takes the same lock to delete files.
take_lock() {
  local waited=0 pid
  if command -v flock >/dev/null; then
    exec 9>>"$LOCK_FILE" || return 1
    flock -w "$LOCK_WAIT" 9
    return
  fi
  until mkdir "$LOCK_FILE.d" 2>/dev/null; do
    # A holder that died without cleaning up (killed, server restart) left its pid.
    pid="$(cat "$LOCK_FILE.d/pid" 2>/dev/null)"
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      echo "Removing a stale deploy lock left by process $pid"
      rm -f "$LOCK_FILE.d/pid"
      rmdir "$LOCK_FILE.d" 2>/dev/null
      continue
    fi
    [ "$waited" -lt "$LOCK_WAIT" ] || return 1
    sleep 1
    waited=$((waited + 1))
  done
  echo "$$" >"$LOCK_FILE.d/pid"
  trap 'rm -f "$LOCK_FILE.d/pid"; rmdir "$LOCK_FILE.d" 2>/dev/null' EXIT
}

# The commit this hook last installed in full, if Git still has it.
installed_rev() {
  local rev
  [ -f "$INSTALLED_FILE" ] || return 0
  rev="$(tr -d '[:space:]' <"$INSTALLED_FILE")"
  if [ -n "$rev" ] && git --git-dir="$GIT_DIR" cat-file -e "$rev^{commit}" 2>/dev/null; then
    printf '%s' "$rev"
  fi
}

record_installed() {
  printf '%s\n' "$1" >"$INSTALLED_FILE.$$" && mv -f "$INSTALLED_FILE.$$" "$INSTALLED_FILE" &&
    rm -f "$ATTEMPTED_FILE" && rm -rf -- "$ROLLBACK_DIR"
}

echo "Post-receive: triggered at $(date)"
status=0
locked=false
while read -r oldrev newrev ref; do
  if [ "$ref" != "refs/heads/$BRANCH" ] || [ "$newrev" = "$ZERO_REV" ]; then
    echo "Ref $ref received. Ignoring."
    continue
  fi
  if [ "$locked" = false ]; then
    take_lock || { echo "Another deploy holds $LOCK_FILE; gave up after ${LOCK_WAIT}s"; echo "Deployment failed"; status=1; continue; }
    locked=true
  fi
  tip="$(git --git-dir="$GIT_DIR" rev-parse -q --verify "refs/heads/$BRANCH")"
  if [ "$tip" != "$newrev" ]; then
    echo "Skipping $newrev: $BRANCH is now $tip, which its own push installs"
    echo "Deployment failed"
    status=1
    continue
  fi
  base="$(installed_rev)"
  if [ -n "$base" ] && [ "$base" != "$oldrev" ]; then
    echo "Comparing against $base, the last commit installed in full"
  fi
  echo "Ref $ref received. Deploying $BRANCH to $TARGET..."
  if (deploy "${base:-$oldrev}" "$newrev") && record_installed "$newrev"; then
    echo "Deployment successful"
    echo "DEPLOY_OK $newrev"
  else
    echo "Deployment failed"
    status=1
  fi
done
exit "$status"
