import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-d1-sqlite'
import { migrateSQLRowIDs } from '@payloadcms/db-d1-sqlite/migration-utils'

// Payload's row-ID conversion (4.0.0-beta.15): array and block rows get an
// integer id, and their old text id moves to _uuid. Written by
// `payload migrate:create --file @payloadcms/db-d1-sqlite/row-ids`.
//
// The conversion checks for _uuid before its atomic batch, so two Workers
// booting at once (prodMigrations) could both convert, and the second would
// copy the new integer ids over _uuid. A one-row lock table lets only one run:
// a second one fails, and the next boot finds the migration done.
const LOCK = 'payload_beta_15_row_ids_lock'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE IF NOT EXISTS ${sql.identifier(LOCK)} (id integer PRIMARY KEY)`)

  try {
    await db.run(sql`INSERT INTO ${sql.identifier(LOCK)} (id) VALUES (1)`)
  } catch (error) {
    throw new Error(
      `Another process is converting row IDs. If none is, drop the ${LOCK} table and migrate again.`,
      { cause: error },
    )
  }

  try {
    await convert(db)
  } finally {
    await db.run(sql`DROP TABLE IF EXISTS ${sql.identifier(LOCK)}`)
  }
}

const convert = async (db: MigrateUpArgs['db']): Promise<void> => {
  await migrateSQLRowIDs({ db, plan: {
    "createStatements": [
      "CREATE TABLE `__payload_rows_1` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`created_at` text,\n\t`expires_at` text NOT NULL,\n\t`refresh_count` numeric,\n\t`refreshed_at` text,\n\t`label` text,\n\t`type` text,\n\t`metadata` text,\n\t`_uuid` text NOT NULL,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_3` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`link_type` text DEFAULT 'reference',\n\t`link_new_tab` integer,\n\t`link_label` text,\n\t`link_variant` text DEFAULT 'primary',\n\t`link_url` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_5` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`eyebrow` text,\n\t`heading` text,\n\t`body` text,\n\t`align` text DEFAULT 'start',\n\t`section_options_skin` text DEFAULT 'light',\n\t`section_options_width` text DEFAULT 'default',\n\t`section_options_padding_top` text DEFAULT 'md',\n\t`section_options_padding_bottom` text DEFAULT 'md',\n\t`section_options_anchor` text,\n\t`section_options_hidden` integer DEFAULT false,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_7` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`link_type` text DEFAULT 'reference',\n\t`link_new_tab` integer,\n\t`link_label` text,\n\t`link_variant` text DEFAULT 'primary',\n\t`link_url` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `__payload_rows_5`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_9` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`eyebrow` text,\n\t`heading` text,\n\t`body` text,\n\t`media_id` integer,\n\t`media_position` text DEFAULT 'end',\n\t`section_options_skin` text DEFAULT 'light',\n\t`section_options_width` text DEFAULT 'default',\n\t`section_options_padding_top` text DEFAULT 'md',\n\t`section_options_padding_bottom` text DEFAULT 'md',\n\t`section_options_anchor` text,\n\t`section_options_hidden` integer DEFAULT false,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE set null,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_11` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`link_type` text DEFAULT 'reference',\n\t`link_new_tab` integer,\n\t`link_label` text,\n\t`link_variant` text DEFAULT 'primary',\n\t`link_url` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `__payload_rows_9`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_13` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`media_id` integer,\n\t`section_options_skin` text DEFAULT 'light',\n\t`section_options_width` text DEFAULT 'default',\n\t`section_options_padding_top` text DEFAULT 'md',\n\t`section_options_padding_bottom` text DEFAULT 'md',\n\t`section_options_anchor` text,\n\t`section_options_hidden` integer DEFAULT false,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE set null,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_15` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`heading` text,\n\t`columns` text DEFAULT '3',\n\t`section_options_skin` text DEFAULT 'light',\n\t`section_options_width` text DEFAULT 'default',\n\t`section_options_padding_top` text DEFAULT 'md',\n\t`section_options_padding_bottom` text DEFAULT 'md',\n\t`section_options_anchor` text,\n\t`section_options_hidden` integer DEFAULT false,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_17` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`title` text,\n\t`text` text,\n\t`image_id` integer,\n\t`link_type` text DEFAULT 'reference',\n\t`link_new_tab` integer,\n\t`link_label` text,\n\t`link_url` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`image_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE set null,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `__payload_rows_15`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_19` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`quote` text,\n\t`attribution` text,\n\t`role` text,\n\t`image_id` integer,\n\t`section_options_skin` text DEFAULT 'light',\n\t`section_options_width` text DEFAULT 'default',\n\t`section_options_padding_top` text DEFAULT 'md',\n\t`section_options_padding_bottom` text DEFAULT 'md',\n\t`section_options_anchor` text,\n\t`section_options_hidden` integer DEFAULT false,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`image_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE set null,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_21` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`heading` text,\n\t`body` text,\n\t`section_options_skin` text DEFAULT 'light',\n\t`section_options_width` text DEFAULT 'default',\n\t`section_options_padding_top` text DEFAULT 'md',\n\t`section_options_padding_bottom` text DEFAULT 'md',\n\t`section_options_anchor` text,\n\t`section_options_hidden` integer DEFAULT false,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_23` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`link_type` text DEFAULT 'reference',\n\t`link_new_tab` integer,\n\t`link_label` text,\n\t`link_variant` text DEFAULT 'primary',\n\t`link_url` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `__payload_rows_21`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_25` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`heading` text,\n\t`body` text,\n\t`form_id` integer,\n\t`section_options_skin` text DEFAULT 'light',\n\t`section_options_width` text DEFAULT 'default',\n\t`section_options_padding_top` text DEFAULT 'md',\n\t`section_options_padding_bottom` text DEFAULT 'md',\n\t`section_options_anchor` text,\n\t`section_options_hidden` integer DEFAULT false,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`form_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE set null,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_27` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`doc_id` integer,\n\t`url` text,\n\t`label` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`doc_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE set null,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_29` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`name` text NOT NULL,\n\t`label` text,\n\t`width` numeric,\n\t`required` integer,\n\t`default_value` integer,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_31` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`name` text NOT NULL,\n\t`label` text,\n\t`width` numeric,\n\t`required` integer,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_33` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`message` text,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_35` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`name` text NOT NULL,\n\t`label` text,\n\t`width` numeric,\n\t`default_value` numeric,\n\t`required` integer,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_37` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`name` text NOT NULL,\n\t`label` text,\n\t`width` numeric,\n\t`default_value` text,\n\t`placeholder` text,\n\t`required` integer,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_39` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`label` text NOT NULL,\n\t`value` text NOT NULL,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `__payload_rows_37`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_41` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`name` text NOT NULL,\n\t`label` text,\n\t`width` numeric,\n\t`default_value` text,\n\t`required` integer,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_43` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`_path` text NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`name` text NOT NULL,\n\t`label` text,\n\t`width` numeric,\n\t`default_value` text,\n\t`required` integer,\n\t`block_name` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_45` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`email_to` text,\n\t`cc` text,\n\t`bcc` text,\n\t`reply_to` text,\n\t`email_from` text,\n\t`subject` text DEFAULT 'You''ve received a new message.' NOT NULL,\n\t`message` text,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade\n);\n",
      "CREATE TABLE `__payload_rows_47` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`field` text NOT NULL,\n\t`value` text NOT NULL,\n\t`_uuid` text,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `form_submissions`(`id`) ON UPDATE no action ON DELETE cascade\n);\n"
    ],
    "dialect": "sqlite",
    "idType": "number",
    "indexStatements": [
      "CREATE INDEX `users_sessions_order_idx` ON `users_sessions` (`_order`);",
      "CREATE INDEX `users_sessions_parent_id_idx` ON `users_sessions` (`_parent_id`);",
      "CREATE UNIQUE INDEX `users_sessions_parent_uuid_idx` ON `users_sessions` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `pages_hero_links_order_idx` ON `pages_hero_links` (`_order`);",
      "CREATE INDEX `pages_hero_links_parent_id_idx` ON `pages_hero_links` (`_parent_id`);",
      "CREATE UNIQUE INDEX `pages_hero_links_parent_uuid_idx` ON `pages_hero_links` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `pages_blocks_content_links_order_idx` ON `pages_blocks_content_links` (`_order`);",
      "CREATE INDEX `pages_blocks_content_links_parent_id_idx` ON `pages_blocks_content_links` (`_parent_id`);",
      "CREATE UNIQUE INDEX `pages_blocks_content_links_parent_uuid_idx` ON `pages_blocks_content_links` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `pages_blocks_content_order_idx` ON `pages_blocks_content` (`_order`);",
      "CREATE INDEX `pages_blocks_content_parent_id_idx` ON `pages_blocks_content` (`_parent_id`);",
      "CREATE INDEX `pages_blocks_content_path_idx` ON `pages_blocks_content` (`_path`);",
      "CREATE INDEX `pages_blocks_content_media_links_order_idx` ON `pages_blocks_content_media_links` (`_order`);",
      "CREATE INDEX `pages_blocks_content_media_links_parent_id_idx` ON `pages_blocks_content_media_links` (`_parent_id`);",
      "CREATE UNIQUE INDEX `pages_blocks_content_media_links_parent_uuid_idx` ON `pages_blocks_content_media_links` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `pages_blocks_content_media_order_idx` ON `pages_blocks_content_media` (`_order`);",
      "CREATE INDEX `pages_blocks_content_media_parent_id_idx` ON `pages_blocks_content_media` (`_parent_id`);",
      "CREATE INDEX `pages_blocks_content_media_path_idx` ON `pages_blocks_content_media` (`_path`);",
      "CREATE INDEX `pages_blocks_content_media_media_idx` ON `pages_blocks_content_media` (`media_id`);",
      "CREATE INDEX `pages_blocks_media_order_idx` ON `pages_blocks_media` (`_order`);",
      "CREATE INDEX `pages_blocks_media_parent_id_idx` ON `pages_blocks_media` (`_parent_id`);",
      "CREATE INDEX `pages_blocks_media_path_idx` ON `pages_blocks_media` (`_path`);",
      "CREATE INDEX `pages_blocks_media_media_idx` ON `pages_blocks_media` (`media_id`);",
      "CREATE INDEX `pages_blocks_card_grid_cards_order_idx` ON `pages_blocks_card_grid_cards` (`_order`);",
      "CREATE INDEX `pages_blocks_card_grid_cards_parent_id_idx` ON `pages_blocks_card_grid_cards` (`_parent_id`);",
      "CREATE INDEX `pages_blocks_card_grid_cards_image_idx` ON `pages_blocks_card_grid_cards` (`image_id`);",
      "CREATE UNIQUE INDEX `pages_blocks_card_grid_cards_parent_uuid_idx` ON `pages_blocks_card_grid_cards` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `pages_blocks_card_grid_order_idx` ON `pages_blocks_card_grid` (`_order`);",
      "CREATE INDEX `pages_blocks_card_grid_parent_id_idx` ON `pages_blocks_card_grid` (`_parent_id`);",
      "CREATE INDEX `pages_blocks_card_grid_path_idx` ON `pages_blocks_card_grid` (`_path`);",
      "CREATE INDEX `pages_blocks_blockquote_order_idx` ON `pages_blocks_blockquote` (`_order`);",
      "CREATE INDEX `pages_blocks_blockquote_parent_id_idx` ON `pages_blocks_blockquote` (`_parent_id`);",
      "CREATE INDEX `pages_blocks_blockquote_path_idx` ON `pages_blocks_blockquote` (`_path`);",
      "CREATE INDEX `pages_blocks_blockquote_image_idx` ON `pages_blocks_blockquote` (`image_id`);",
      "CREATE INDEX `pages_blocks_call_to_action_links_order_idx` ON `pages_blocks_call_to_action_links` (`_order`);",
      "CREATE INDEX `pages_blocks_call_to_action_links_parent_id_idx` ON `pages_blocks_call_to_action_links` (`_parent_id`);",
      "CREATE UNIQUE INDEX `pages_blocks_call_to_action_links_parent_uuid_idx` ON `pages_blocks_call_to_action_links` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `pages_blocks_call_to_action_order_idx` ON `pages_blocks_call_to_action` (`_order`);",
      "CREATE INDEX `pages_blocks_call_to_action_parent_id_idx` ON `pages_blocks_call_to_action` (`_parent_id`);",
      "CREATE INDEX `pages_blocks_call_to_action_path_idx` ON `pages_blocks_call_to_action` (`_path`);",
      "CREATE INDEX `pages_blocks_form_order_idx` ON `pages_blocks_form` (`_order`);",
      "CREATE INDEX `pages_blocks_form_parent_id_idx` ON `pages_blocks_form` (`_parent_id`);",
      "CREATE INDEX `pages_blocks_form_path_idx` ON `pages_blocks_form` (`_path`);",
      "CREATE INDEX `pages_blocks_form_form_idx` ON `pages_blocks_form` (`form_id`);",
      "CREATE INDEX `pages_breadcrumbs_order_idx` ON `pages_breadcrumbs` (`_order`);",
      "CREATE INDEX `pages_breadcrumbs_parent_id_idx` ON `pages_breadcrumbs` (`_parent_id`);",
      "CREATE INDEX `pages_breadcrumbs_doc_idx` ON `pages_breadcrumbs` (`doc_id`);",
      "CREATE UNIQUE INDEX `pages_breadcrumbs_parent_uuid_idx` ON `pages_breadcrumbs` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `forms_blocks_checkbox_order_idx` ON `forms_blocks_checkbox` (`_order`);",
      "CREATE INDEX `forms_blocks_checkbox_parent_id_idx` ON `forms_blocks_checkbox` (`_parent_id`);",
      "CREATE INDEX `forms_blocks_checkbox_path_idx` ON `forms_blocks_checkbox` (`_path`);",
      "CREATE INDEX `forms_blocks_email_order_idx` ON `forms_blocks_email` (`_order`);",
      "CREATE INDEX `forms_blocks_email_parent_id_idx` ON `forms_blocks_email` (`_parent_id`);",
      "CREATE INDEX `forms_blocks_email_path_idx` ON `forms_blocks_email` (`_path`);",
      "CREATE INDEX `forms_blocks_message_order_idx` ON `forms_blocks_message` (`_order`);",
      "CREATE INDEX `forms_blocks_message_parent_id_idx` ON `forms_blocks_message` (`_parent_id`);",
      "CREATE INDEX `forms_blocks_message_path_idx` ON `forms_blocks_message` (`_path`);",
      "CREATE INDEX `forms_blocks_number_order_idx` ON `forms_blocks_number` (`_order`);",
      "CREATE INDEX `forms_blocks_number_parent_id_idx` ON `forms_blocks_number` (`_parent_id`);",
      "CREATE INDEX `forms_blocks_number_path_idx` ON `forms_blocks_number` (`_path`);",
      "CREATE INDEX `forms_blocks_select_options_order_idx` ON `forms_blocks_select_options` (`_order`);",
      "CREATE INDEX `forms_blocks_select_options_parent_id_idx` ON `forms_blocks_select_options` (`_parent_id`);",
      "CREATE UNIQUE INDEX `forms_blocks_select_options_parent_uuid_idx` ON `forms_blocks_select_options` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `forms_blocks_select_order_idx` ON `forms_blocks_select` (`_order`);",
      "CREATE INDEX `forms_blocks_select_parent_id_idx` ON `forms_blocks_select` (`_parent_id`);",
      "CREATE INDEX `forms_blocks_select_path_idx` ON `forms_blocks_select` (`_path`);",
      "CREATE INDEX `forms_blocks_text_order_idx` ON `forms_blocks_text` (`_order`);",
      "CREATE INDEX `forms_blocks_text_parent_id_idx` ON `forms_blocks_text` (`_parent_id`);",
      "CREATE INDEX `forms_blocks_text_path_idx` ON `forms_blocks_text` (`_path`);",
      "CREATE INDEX `forms_blocks_textarea_order_idx` ON `forms_blocks_textarea` (`_order`);",
      "CREATE INDEX `forms_blocks_textarea_parent_id_idx` ON `forms_blocks_textarea` (`_parent_id`);",
      "CREATE INDEX `forms_blocks_textarea_path_idx` ON `forms_blocks_textarea` (`_path`);",
      "CREATE INDEX `forms_emails_order_idx` ON `forms_emails` (`_order`);",
      "CREATE INDEX `forms_emails_parent_id_idx` ON `forms_emails` (`_parent_id`);",
      "CREATE UNIQUE INDEX `forms_emails_parent_uuid_idx` ON `forms_emails` (`_parent_id`,`_uuid`);",
      "CREATE INDEX `form_submissions_submission_data_order_idx` ON `form_submissions_submission_data` (`_order`);",
      "CREATE INDEX `form_submissions_submission_data_parent_id_idx` ON `form_submissions_submission_data` (`_parent_id`);",
      "CREATE UNIQUE INDEX `form_submissions_submission_data_parent_uuid_idx` ON `form_submissions_submission_data` (`_parent_id`,`_uuid`);"
    ],
    "tables": [
      {
        "name": "users_sessions",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "created_at",
          "expires_at",
          "refresh_count",
          "refreshed_at",
          "label",
          "type",
          "metadata",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "users_sessions",
        "knownIndexes": [
          "users_sessions_order_idx",
          "users_sessions_parent_id_idx"
        ],
        "mapping": "__payload_row_map_0",
        "serialColumns": [],
        "temporary": "__payload_rows_1"
      },
      {
        "name": "pages_hero_links",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "link_type",
          "link_new_tab",
          "link_label",
          "link_variant",
          "link_url",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_hero_links",
        "knownIndexes": [
          "pages_hero_links_order_idx",
          "pages_hero_links_parent_id_idx"
        ],
        "mapping": "__payload_row_map_2",
        "serialColumns": [],
        "temporary": "__payload_rows_3"
      },
      {
        "name": "pages_blocks_content",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "eyebrow",
          "heading",
          "body",
          "align",
          "section_options_skin",
          "section_options_width",
          "section_options_padding_top",
          "section_options_padding_bottom",
          "section_options_anchor",
          "section_options_hidden",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_blocks_content",
        "knownIndexes": [
          "pages_blocks_content_order_idx",
          "pages_blocks_content_parent_id_idx",
          "pages_blocks_content_path_idx"
        ],
        "mapping": "__payload_row_map_4",
        "serialColumns": [],
        "temporary": "__payload_rows_5"
      },
      {
        "name": "pages_blocks_content_links",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "link_type",
          "link_new_tab",
          "link_label",
          "link_variant",
          "link_url",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "pages_blocks_content"
          }
        ],
        "key": "pages_blocks_content_links",
        "knownIndexes": [
          "pages_blocks_content_links_order_idx",
          "pages_blocks_content_links_parent_id_idx"
        ],
        "mapping": "__payload_row_map_6",
        "serialColumns": [],
        "temporary": "__payload_rows_7"
      },
      {
        "name": "pages_blocks_content_media",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "eyebrow",
          "heading",
          "body",
          "media_id",
          "media_position",
          "section_options_skin",
          "section_options_width",
          "section_options_padding_top",
          "section_options_padding_bottom",
          "section_options_anchor",
          "section_options_hidden",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_blocks_content_media",
        "knownIndexes": [
          "pages_blocks_content_media_order_idx",
          "pages_blocks_content_media_parent_id_idx",
          "pages_blocks_content_media_path_idx",
          "pages_blocks_content_media_media_idx"
        ],
        "mapping": "__payload_row_map_8",
        "serialColumns": [],
        "temporary": "__payload_rows_9"
      },
      {
        "name": "pages_blocks_content_media_links",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "link_type",
          "link_new_tab",
          "link_label",
          "link_variant",
          "link_url",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "pages_blocks_content_media"
          }
        ],
        "key": "pages_blocks_content_media_links",
        "knownIndexes": [
          "pages_blocks_content_media_links_order_idx",
          "pages_blocks_content_media_links_parent_id_idx"
        ],
        "mapping": "__payload_row_map_10",
        "serialColumns": [],
        "temporary": "__payload_rows_11"
      },
      {
        "name": "pages_blocks_media",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "media_id",
          "section_options_skin",
          "section_options_width",
          "section_options_padding_top",
          "section_options_padding_bottom",
          "section_options_anchor",
          "section_options_hidden",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_blocks_media",
        "knownIndexes": [
          "pages_blocks_media_order_idx",
          "pages_blocks_media_parent_id_idx",
          "pages_blocks_media_path_idx",
          "pages_blocks_media_media_idx"
        ],
        "mapping": "__payload_row_map_12",
        "serialColumns": [],
        "temporary": "__payload_rows_13"
      },
      {
        "name": "pages_blocks_card_grid",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "heading",
          "columns",
          "section_options_skin",
          "section_options_width",
          "section_options_padding_top",
          "section_options_padding_bottom",
          "section_options_anchor",
          "section_options_hidden",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_blocks_card_grid",
        "knownIndexes": [
          "pages_blocks_card_grid_order_idx",
          "pages_blocks_card_grid_parent_id_idx",
          "pages_blocks_card_grid_path_idx"
        ],
        "mapping": "__payload_row_map_14",
        "serialColumns": [],
        "temporary": "__payload_rows_15"
      },
      {
        "name": "pages_blocks_card_grid_cards",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "title",
          "text",
          "image_id",
          "link_type",
          "link_new_tab",
          "link_label",
          "link_url",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "pages_blocks_card_grid"
          }
        ],
        "key": "pages_blocks_card_grid_cards",
        "knownIndexes": [
          "pages_blocks_card_grid_cards_order_idx",
          "pages_blocks_card_grid_cards_parent_id_idx",
          "pages_blocks_card_grid_cards_image_idx"
        ],
        "mapping": "__payload_row_map_16",
        "serialColumns": [],
        "temporary": "__payload_rows_17"
      },
      {
        "name": "pages_blocks_blockquote",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "quote",
          "attribution",
          "role",
          "image_id",
          "section_options_skin",
          "section_options_width",
          "section_options_padding_top",
          "section_options_padding_bottom",
          "section_options_anchor",
          "section_options_hidden",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_blocks_blockquote",
        "knownIndexes": [
          "pages_blocks_blockquote_order_idx",
          "pages_blocks_blockquote_parent_id_idx",
          "pages_blocks_blockquote_path_idx",
          "pages_blocks_blockquote_image_idx"
        ],
        "mapping": "__payload_row_map_18",
        "serialColumns": [],
        "temporary": "__payload_rows_19"
      },
      {
        "name": "pages_blocks_call_to_action",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "heading",
          "body",
          "section_options_skin",
          "section_options_width",
          "section_options_padding_top",
          "section_options_padding_bottom",
          "section_options_anchor",
          "section_options_hidden",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_blocks_call_to_action",
        "knownIndexes": [
          "pages_blocks_call_to_action_order_idx",
          "pages_blocks_call_to_action_parent_id_idx",
          "pages_blocks_call_to_action_path_idx"
        ],
        "mapping": "__payload_row_map_20",
        "serialColumns": [],
        "temporary": "__payload_rows_21"
      },
      {
        "name": "pages_blocks_call_to_action_links",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "link_type",
          "link_new_tab",
          "link_label",
          "link_variant",
          "link_url",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "pages_blocks_call_to_action"
          }
        ],
        "key": "pages_blocks_call_to_action_links",
        "knownIndexes": [
          "pages_blocks_call_to_action_links_order_idx",
          "pages_blocks_call_to_action_links_parent_id_idx"
        ],
        "mapping": "__payload_row_map_22",
        "serialColumns": [],
        "temporary": "__payload_rows_23"
      },
      {
        "name": "pages_blocks_form",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "heading",
          "body",
          "form_id",
          "section_options_skin",
          "section_options_width",
          "section_options_padding_top",
          "section_options_padding_bottom",
          "section_options_anchor",
          "section_options_hidden",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_blocks_form",
        "knownIndexes": [
          "pages_blocks_form_order_idx",
          "pages_blocks_form_parent_id_idx",
          "pages_blocks_form_path_idx",
          "pages_blocks_form_form_idx"
        ],
        "mapping": "__payload_row_map_24",
        "serialColumns": [],
        "temporary": "__payload_rows_25"
      },
      {
        "name": "pages_breadcrumbs",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "doc_id",
          "url",
          "label",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "pages_breadcrumbs",
        "knownIndexes": [
          "pages_breadcrumbs_order_idx",
          "pages_breadcrumbs_parent_id_idx",
          "pages_breadcrumbs_doc_idx"
        ],
        "mapping": "__payload_row_map_26",
        "serialColumns": [],
        "temporary": "__payload_rows_27"
      },
      {
        "name": "forms_blocks_checkbox",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "name",
          "label",
          "width",
          "required",
          "default_value",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "forms_blocks_checkbox",
        "knownIndexes": [
          "forms_blocks_checkbox_order_idx",
          "forms_blocks_checkbox_parent_id_idx",
          "forms_blocks_checkbox_path_idx"
        ],
        "mapping": "__payload_row_map_28",
        "serialColumns": [],
        "temporary": "__payload_rows_29"
      },
      {
        "name": "forms_blocks_email",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "name",
          "label",
          "width",
          "required",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "forms_blocks_email",
        "knownIndexes": [
          "forms_blocks_email_order_idx",
          "forms_blocks_email_parent_id_idx",
          "forms_blocks_email_path_idx"
        ],
        "mapping": "__payload_row_map_30",
        "serialColumns": [],
        "temporary": "__payload_rows_31"
      },
      {
        "name": "forms_blocks_message",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "message",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "forms_blocks_message",
        "knownIndexes": [
          "forms_blocks_message_order_idx",
          "forms_blocks_message_parent_id_idx",
          "forms_blocks_message_path_idx"
        ],
        "mapping": "__payload_row_map_32",
        "serialColumns": [],
        "temporary": "__payload_rows_33"
      },
      {
        "name": "forms_blocks_number",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "name",
          "label",
          "width",
          "default_value",
          "required",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "forms_blocks_number",
        "knownIndexes": [
          "forms_blocks_number_order_idx",
          "forms_blocks_number_parent_id_idx",
          "forms_blocks_number_path_idx"
        ],
        "mapping": "__payload_row_map_34",
        "serialColumns": [],
        "temporary": "__payload_rows_35"
      },
      {
        "name": "forms_blocks_select",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "name",
          "label",
          "width",
          "default_value",
          "placeholder",
          "required",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "forms_blocks_select",
        "knownIndexes": [
          "forms_blocks_select_order_idx",
          "forms_blocks_select_parent_id_idx",
          "forms_blocks_select_path_idx"
        ],
        "mapping": "__payload_row_map_36",
        "serialColumns": [],
        "temporary": "__payload_rows_37"
      },
      {
        "name": "forms_blocks_select_options",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "label",
          "value",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "forms_blocks_select"
          }
        ],
        "key": "forms_blocks_select_options",
        "knownIndexes": [
          "forms_blocks_select_options_order_idx",
          "forms_blocks_select_options_parent_id_idx"
        ],
        "mapping": "__payload_row_map_38",
        "serialColumns": [],
        "temporary": "__payload_rows_39"
      },
      {
        "name": "forms_blocks_text",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "name",
          "label",
          "width",
          "default_value",
          "required",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "forms_blocks_text",
        "knownIndexes": [
          "forms_blocks_text_order_idx",
          "forms_blocks_text_parent_id_idx",
          "forms_blocks_text_path_idx"
        ],
        "mapping": "__payload_row_map_40",
        "serialColumns": [],
        "temporary": "__payload_rows_41"
      },
      {
        "name": "forms_blocks_textarea",
        "columns": [
          "_order",
          "_parent_id",
          "_path",
          "id",
          "name",
          "label",
          "width",
          "default_value",
          "required",
          "block_name",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "forms_blocks_textarea",
        "knownIndexes": [
          "forms_blocks_textarea_order_idx",
          "forms_blocks_textarea_parent_id_idx",
          "forms_blocks_textarea_path_idx"
        ],
        "mapping": "__payload_row_map_42",
        "serialColumns": [],
        "temporary": "__payload_rows_43"
      },
      {
        "name": "forms_emails",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "email_to",
          "cc",
          "bcc",
          "reply_to",
          "email_from",
          "subject",
          "message",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "forms_emails",
        "knownIndexes": [
          "forms_emails_order_idx",
          "forms_emails_parent_id_idx"
        ],
        "mapping": "__payload_row_map_44",
        "serialColumns": [],
        "temporary": "__payload_rows_45"
      },
      {
        "name": "form_submissions_submission_data",
        "columns": [
          "_order",
          "_parent_id",
          "id",
          "field",
          "value",
          "_uuid"
        ],
        "conversion": {
          "newType": "integer",
          "oldType": "text"
        },
        "foreignKeys": [],
        "key": "form_submissions_submission_data",
        "knownIndexes": [
          "form_submissions_submission_data_order_idx",
          "form_submissions_submission_data_parent_id_idx"
        ],
        "mapping": "__payload_row_map_46",
        "serialColumns": [],
        "temporary": "__payload_rows_47"
      }
    ]
  } })
}

// One way: Payload ships no reverse conversion, and beta.12 cannot read
// integer row ids, so refuse rather than report a rollback that did not happen.
export async function down(_args: MigrateDownArgs): Promise<void> {
  throw new Error('payload_beta_15 converts row IDs one way and cannot be rolled back. Restore a backup instead.')
}
