import path from "node:path";
import { fileURLToPath } from "node:url";

import { payloadCache } from "@patronage/launch-payload-cache";
import { formBuilderPlugin } from "@payloadcms/plugin-form-builder";
import { nestedDocsPlugin } from "@payloadcms/plugin-nested-docs";
import { lexicalEditor } from "@payloadcms/richtext-lexical";
import { r2Storage } from "@payloadcms/storage-r2";
import { env } from "cloudflare:workers";
import { buildConfig } from "payload";

import { Authors } from "./collections/authors";
import { Categories } from "./collections/categories";
import { Media } from "./collections/media";
import { Pages } from "./collections/pages";
import { Posts } from "./collections/posts";
import { Users } from "./collections/users";
import { database } from "./db";
import {
  DEMO_LOCALES_DIR,
  demoLocalization,
  hasDemoLocales,
} from "./demo-locales";
import { formOverrides } from "./forms";
import { SiteSettings } from "./globals/site-settings";
import { clearTags } from "./lib/clear-tags";
import { mcp } from "./mcp";
import { redirects } from "./redirects";
import { richTextBlocks } from "./rich-text/blocks";
import { seo } from "./seo";

// import.meta.dirname is undefined in workerd, so derive it from the URL.
// oxlint-disable-next-line unicorn/prefer-import-meta-properties
const dirname = path.dirname(fileURLToPath(import.meta.url));

export default buildConfig({
  admin: {
    components: {
      // Local sign-in for the demo account; see lib/local-login.ts. After a
      // logout, "Sign in with Access" signs in again; see lib/access-opt-out.ts.
      beforeLogin: [
        "/components/admin/local-login-link#LocalLoginLink",
        "/components/admin/access-sign-in-link#AccessSignInLink",
      ],
    },
    importMap: {
      baseDir: path.resolve(dirname),
    },
    user: Users.slug,
  },
  collections: [Users, Pages, Posts, Authors, Categories, Media],
  db: await database(),
  editor: lexicalEditor({
    features: ({ defaultFeatures }) => [...defaultFeatures, richTextBlocks()],
  }),
  globals: [SiteSettings],
  // Off unless PAYLOAD_DEMO_LOCALES is set, which is for local trials only.
  localization: demoLocalization(),
  plugins: [
    mcp(),
    // Forms and their submissions. Field types are limited to what
    // @launch/ui's Form draws. Without an email adapter, form emails are
    // written to the log.
    formBuilderPlugin({
      fields: {
        country: false,
        date: false,
        payment: false,
        state: false,
        upload: false,
      },
      formOverrides,
      formSubmissionOverrides: { admin: { group: "Forms" } },
      redirectRelationships: ["pages"],
    }),
    // Child pages get a `parent` and `breadcrumbs`; the last crumb is the path.
    nestedDocsPlugin({
      collections: ["pages"],
      generateLabel: (_, doc) => String(doc.title),
      generateURL: (docs) => docs.map((doc) => `/${String(doc.slug)}`).join(""),
    }),
    redirects(),
    seo(),
    // Clears cached content (lib/content.ts) when it is published, unpublished
    // or deleted. Last, so it also covers the collections the others add.
    // Visitors create submissions, and no page shows one.
    payloadCache({ clearTags, exclude: ["form-submissions"] }),
  ],
  secret: env.PAYLOAD_SECRET || "",
  storage: [
    r2Storage({
      bucket: env.R2,
      collections: { media: true },
    }),
  ],
  typescript: {
    // The CLI writes the types whenever it makes a migration. With the
    // demo's locales on they differ, and stay out of the committed file.
    outputFile: hasDemoLocales
      ? path.resolve(dirname, "..", DEMO_LOCALES_DIR, "payload-types.ts")
      : path.resolve(dirname, "payload-types.ts"),
  },
});
