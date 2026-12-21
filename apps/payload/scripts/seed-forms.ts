// Creates the demo forms and adds the Apply and Get involved form sections to
// pages that have none, leaving everything else alone: `pnpm seed:forms`.
// Safe on a site with real edits, unlike `pnpm seed`, which resets the demo:
// a page with unpublished changes is skipped with a warning.
import config from "@payload-config";
import { getPayload } from "payload";

import { seedFormSections } from "../src/seed";

const payload = await getPayload({ config });

await seedFormSections(payload);

await payload.destroy();
