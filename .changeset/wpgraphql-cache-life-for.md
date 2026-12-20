---
"@patronage/launch-wpgraphql": patch
---

Add `cacheLifeFor(tags)`, which picks a cached WordPress read's life from its tags: 30 days for a read an edit can expire (a Smart Cache node or list key, or a `path:` tag) and one day for a read with only the catch-all tag, both refreshing hourly. `list:user`, which Smart Cache never purges, malformed tags and tags over the cache's 256-character limit don't earn the long life.
