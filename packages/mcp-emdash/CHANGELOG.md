# @patronage/mcp-emdash

## 0.1.2

### Patch Changes

- 94f21d4: Updated dependencies to their latest minor and patch releases.
- Updated dependencies [94f21d4]
- Updated dependencies [65622e9]
  - @patronage/mcp-core@0.5.0

## 0.1.1

### Patch Changes

- f0eb5d1: Updated dependencies to their latest minor and patch releases.
- Updated dependencies [f0eb5d1]
- Updated dependencies [f0eb5d1]
- Updated dependencies [942697f]
- Updated dependencies [942697f]
  - @patronage/mcp-core@0.4.0

## 0.1.0

### Minor Changes

- 527b261: New package: the `emdash` connector for the MCP gateway. `emdash.get` reads EmDash's REST API as the signed-in editor, from an allowlist of content, revision, schema, media, menu, taxonomy and search routes, and `describe_site` lists the editor's collections, fields, taxonomies and role.
- 14de958: Add `emdash.apply` with `update_draft`, `create_draft` and `publish` operations. Each write is built on the entry's `_rev`, held for approval where the gateway requires it, and read back for its receipt. `describe_site` and the write preview now read collections from EmDash's admin manifest, so authors as well as editors can use the connector.

### Patch Changes

- @patronage/mcp-core@0.3.1
