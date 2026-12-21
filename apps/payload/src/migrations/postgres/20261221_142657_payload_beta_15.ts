import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import { migrateSQLRowIDs } from '@payloadcms/db-postgres/migration-utils'

// Payload's row-ID conversion (4.0.0-beta.15): array and block rows get a
// serial id, and their old text id moves to _uuid. Written by
// `payload migrate:create --file @payloadcms/db-postgres/row-ids`, then edited
// for branch previews (ADR 0021): the generated plan names no schema, which
// the conversion reads as public, so up() gives each table the adapter's
// schema, and the public schema prefixes were taken out of the SQL so it follows
// search_path.
const plan: Parameters<typeof migrateSQLRowIDs>[0]["plan"] = {
    "createStatements": [
      "CREATE TABLE \"__payload_rows_1\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"created_at\" timestamp(3) with time zone,\n\t\"expires_at\" timestamp(3) with time zone NOT NULL,\n\t\"refresh_count\" numeric,\n\t\"refreshed_at\" timestamp(3) with time zone,\n\t\"label\" varchar,\n\t\"type\" varchar,\n\t\"metadata\" jsonb,\n\t\"_uuid\" varchar NOT NULL\n);\n",
      "CREATE TABLE \"__payload_rows_3\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"link_type\" \"enum_pages_hero_links_link_type\" DEFAULT 'reference',\n\t\"link_new_tab\" boolean,\n\t\"link_label\" varchar,\n\t\"link_variant\" \"enum_pages_hero_links_link_variant\" DEFAULT 'primary',\n\t\"link_url\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_5\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"eyebrow\" varchar,\n\t\"heading\" varchar,\n\t\"body\" jsonb,\n\t\"align\" \"enum_pages_blocks_content_align\" DEFAULT 'start',\n\t\"section_options_skin\" \"enum_pages_blocks_content_skin\" DEFAULT 'light',\n\t\"section_options_width\" \"enum_pages_blocks_content_width\" DEFAULT 'default',\n\t\"section_options_padding_top\" \"enum_pages_blocks_content_padding_top\" DEFAULT 'md',\n\t\"section_options_padding_bottom\" \"enum_pages_blocks_content_padding_bottom\" DEFAULT 'md',\n\t\"section_options_anchor\" varchar,\n\t\"section_options_hidden\" boolean DEFAULT false,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_7\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"link_type\" \"enum_pages_blocks_content_links_link_type\" DEFAULT 'reference',\n\t\"link_new_tab\" boolean,\n\t\"link_label\" varchar,\n\t\"link_variant\" \"enum_pages_blocks_content_links_link_variant\" DEFAULT 'primary',\n\t\"link_url\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_9\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"eyebrow\" varchar,\n\t\"heading\" varchar,\n\t\"body\" jsonb,\n\t\"media_id\" integer,\n\t\"media_position\" \"enum_pages_blocks_content_media_media_position\" DEFAULT 'end',\n\t\"section_options_skin\" \"enum_pages_blocks_content_media_skin\" DEFAULT 'light',\n\t\"section_options_width\" \"enum_pages_blocks_content_media_width\" DEFAULT 'default',\n\t\"section_options_padding_top\" \"enum_pages_blocks_content_media_padding_top\" DEFAULT 'md',\n\t\"section_options_padding_bottom\" \"enum_pages_blocks_content_media_padding_bottom\" DEFAULT 'md',\n\t\"section_options_anchor\" varchar,\n\t\"section_options_hidden\" boolean DEFAULT false,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_11\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"link_type\" \"enum_pages_blocks_content_media_links_link_type\" DEFAULT 'reference',\n\t\"link_new_tab\" boolean,\n\t\"link_label\" varchar,\n\t\"link_variant\" \"enum_pages_blocks_content_media_links_link_variant\" DEFAULT 'primary',\n\t\"link_url\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_13\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"media_id\" integer,\n\t\"section_options_skin\" \"enum_pages_blocks_media_skin\" DEFAULT 'light',\n\t\"section_options_width\" \"enum_pages_blocks_media_width\" DEFAULT 'default',\n\t\"section_options_padding_top\" \"enum_pages_blocks_media_padding_top\" DEFAULT 'md',\n\t\"section_options_padding_bottom\" \"enum_pages_blocks_media_padding_bottom\" DEFAULT 'md',\n\t\"section_options_anchor\" varchar,\n\t\"section_options_hidden\" boolean DEFAULT false,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_15\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"heading\" varchar,\n\t\"columns\" \"enum_pages_blocks_card_grid_columns\" DEFAULT '3',\n\t\"section_options_skin\" \"enum_pages_blocks_card_grid_skin\" DEFAULT 'light',\n\t\"section_options_width\" \"enum_pages_blocks_card_grid_width\" DEFAULT 'default',\n\t\"section_options_padding_top\" \"enum_pages_blocks_card_grid_padding_top\" DEFAULT 'md',\n\t\"section_options_padding_bottom\" \"enum_pages_blocks_card_grid_padding_bottom\" DEFAULT 'md',\n\t\"section_options_anchor\" varchar,\n\t\"section_options_hidden\" boolean DEFAULT false,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_17\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"title\" varchar,\n\t\"text\" varchar,\n\t\"image_id\" integer,\n\t\"link_type\" \"enum_pages_blocks_card_grid_cards_link_type\" DEFAULT 'reference',\n\t\"link_new_tab\" boolean,\n\t\"link_label\" varchar,\n\t\"link_url\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_19\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"quote\" varchar,\n\t\"attribution\" varchar,\n\t\"role\" varchar,\n\t\"image_id\" integer,\n\t\"section_options_skin\" \"enum_pages_blocks_blockquote_skin\" DEFAULT 'light',\n\t\"section_options_width\" \"enum_pages_blocks_blockquote_width\" DEFAULT 'default',\n\t\"section_options_padding_top\" \"enum_pages_blocks_blockquote_padding_top\" DEFAULT 'md',\n\t\"section_options_padding_bottom\" \"enum_pages_blocks_blockquote_padding_bottom\" DEFAULT 'md',\n\t\"section_options_anchor\" varchar,\n\t\"section_options_hidden\" boolean DEFAULT false,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_21\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"heading\" varchar,\n\t\"body\" jsonb,\n\t\"section_options_skin\" \"enum_pages_blocks_call_to_action_skin\" DEFAULT 'light',\n\t\"section_options_width\" \"enum_pages_blocks_call_to_action_width\" DEFAULT 'default',\n\t\"section_options_padding_top\" \"enum_pages_blocks_call_to_action_padding_top\" DEFAULT 'md',\n\t\"section_options_padding_bottom\" \"enum_pages_blocks_call_to_action_padding_bottom\" DEFAULT 'md',\n\t\"section_options_anchor\" varchar,\n\t\"section_options_hidden\" boolean DEFAULT false,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_23\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"link_type\" \"enum_pages_blocks_call_to_action_links_link_type\" DEFAULT 'reference',\n\t\"link_new_tab\" boolean,\n\t\"link_label\" varchar,\n\t\"link_variant\" \"enum_pages_blocks_call_to_action_links_link_variant\" DEFAULT 'primary',\n\t\"link_url\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_25\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"heading\" varchar,\n\t\"body\" jsonb,\n\t\"form_id\" integer,\n\t\"section_options_skin\" \"enum_pages_blocks_form_skin\" DEFAULT 'light',\n\t\"section_options_width\" \"enum_pages_blocks_form_width\" DEFAULT 'default',\n\t\"section_options_padding_top\" \"enum_pages_blocks_form_padding_top\" DEFAULT 'md',\n\t\"section_options_padding_bottom\" \"enum_pages_blocks_form_padding_bottom\" DEFAULT 'md',\n\t\"section_options_anchor\" varchar,\n\t\"section_options_hidden\" boolean DEFAULT false,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_27\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"doc_id\" integer,\n\t\"url\" varchar,\n\t\"label\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_29\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"name\" varchar NOT NULL,\n\t\"label\" varchar,\n\t\"width\" numeric,\n\t\"required\" boolean,\n\t\"default_value\" boolean,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_31\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"name\" varchar NOT NULL,\n\t\"label\" varchar,\n\t\"width\" numeric,\n\t\"required\" boolean,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_33\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"message\" jsonb,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_35\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"name\" varchar NOT NULL,\n\t\"label\" varchar,\n\t\"width\" numeric,\n\t\"default_value\" numeric,\n\t\"required\" boolean,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_37\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"name\" varchar NOT NULL,\n\t\"label\" varchar,\n\t\"width\" numeric,\n\t\"default_value\" varchar,\n\t\"placeholder\" varchar,\n\t\"required\" boolean,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_39\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"label\" varchar NOT NULL,\n\t\"value\" varchar NOT NULL,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_41\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"name\" varchar NOT NULL,\n\t\"label\" varchar,\n\t\"width\" numeric,\n\t\"default_value\" varchar,\n\t\"required\" boolean,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_43\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"_path\" text NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"name\" varchar NOT NULL,\n\t\"label\" varchar,\n\t\"width\" numeric,\n\t\"default_value\" varchar,\n\t\"required\" boolean,\n\t\"block_name\" varchar,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_45\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"email_to\" varchar,\n\t\"cc\" varchar,\n\t\"bcc\" varchar,\n\t\"reply_to\" varchar,\n\t\"email_from\" varchar,\n\t\"subject\" varchar DEFAULT 'You''ve received a new message.' NOT NULL,\n\t\"message\" jsonb,\n\t\"_uuid\" varchar\n);\n",
      "CREATE TABLE \"__payload_rows_47\" (\n\t\"_order\" integer NOT NULL,\n\t\"_parent_id\" integer NOT NULL,\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"field\" varchar NOT NULL,\n\t\"value\" varchar NOT NULL,\n\t\"_uuid\" varchar\n);\n",
      "ALTER TABLE \"__payload_rows_1\" ADD CONSTRAINT \"users_sessions_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"users\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_3\" ADD CONSTRAINT \"pages_hero_links_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_5\" ADD CONSTRAINT \"pages_blocks_content_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_7\" ADD CONSTRAINT \"pages_blocks_content_links_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"__payload_rows_5\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_9\" ADD CONSTRAINT \"pages_blocks_content_media_media_id_media_id_fk\" FOREIGN KEY (\"media_id\") REFERENCES \"media\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_9\" ADD CONSTRAINT \"pages_blocks_content_media_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_11\" ADD CONSTRAINT \"pages_blocks_content_media_links_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"__payload_rows_9\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_13\" ADD CONSTRAINT \"pages_blocks_media_media_id_media_id_fk\" FOREIGN KEY (\"media_id\") REFERENCES \"media\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_13\" ADD CONSTRAINT \"pages_blocks_media_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_15\" ADD CONSTRAINT \"pages_blocks_card_grid_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_17\" ADD CONSTRAINT \"pages_blocks_card_grid_cards_image_id_media_id_fk\" FOREIGN KEY (\"image_id\") REFERENCES \"media\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_17\" ADD CONSTRAINT \"pages_blocks_card_grid_cards_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"__payload_rows_15\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_19\" ADD CONSTRAINT \"pages_blocks_blockquote_image_id_media_id_fk\" FOREIGN KEY (\"image_id\") REFERENCES \"media\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_19\" ADD CONSTRAINT \"pages_blocks_blockquote_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_21\" ADD CONSTRAINT \"pages_blocks_call_to_action_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_23\" ADD CONSTRAINT \"pages_blocks_call_to_action_links_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"__payload_rows_21\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_25\" ADD CONSTRAINT \"pages_blocks_form_form_id_forms_id_fk\" FOREIGN KEY (\"form_id\") REFERENCES \"forms\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_25\" ADD CONSTRAINT \"pages_blocks_form_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_27\" ADD CONSTRAINT \"pages_breadcrumbs_doc_id_pages_id_fk\" FOREIGN KEY (\"doc_id\") REFERENCES \"pages\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_27\" ADD CONSTRAINT \"pages_breadcrumbs_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"pages\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_29\" ADD CONSTRAINT \"forms_blocks_checkbox_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"forms\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_31\" ADD CONSTRAINT \"forms_blocks_email_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"forms\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_33\" ADD CONSTRAINT \"forms_blocks_message_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"forms\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_35\" ADD CONSTRAINT \"forms_blocks_number_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"forms\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_37\" ADD CONSTRAINT \"forms_blocks_select_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"forms\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_39\" ADD CONSTRAINT \"forms_blocks_select_options_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"__payload_rows_37\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_41\" ADD CONSTRAINT \"forms_blocks_text_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"forms\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_43\" ADD CONSTRAINT \"forms_blocks_textarea_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"forms\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_45\" ADD CONSTRAINT \"forms_emails_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"forms\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"__payload_rows_47\" ADD CONSTRAINT \"form_submissions_submission_data_parent_id_fk\" FOREIGN KEY (\"_parent_id\") REFERENCES \"form_submissions\"(\"id\") ON DELETE cascade ON UPDATE no action;"
    ],
    "dialect": "postgresql",
    "idType": "number",
    "indexStatements": [
      "CREATE INDEX \"users_sessions_order_idx\" ON \"users_sessions\" USING btree (\"_order\");",
      "CREATE INDEX \"users_sessions_parent_id_idx\" ON \"users_sessions\" USING btree (\"_parent_id\");",
      "CREATE UNIQUE INDEX \"users_sessions_parent_uuid_idx\" ON \"users_sessions\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"pages_hero_links_order_idx\" ON \"pages_hero_links\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_hero_links_parent_id_idx\" ON \"pages_hero_links\" USING btree (\"_parent_id\");",
      "CREATE UNIQUE INDEX \"pages_hero_links_parent_uuid_idx\" ON \"pages_hero_links\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"pages_blocks_content_links_order_idx\" ON \"pages_blocks_content_links\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_content_links_parent_id_idx\" ON \"pages_blocks_content_links\" USING btree (\"_parent_id\");",
      "CREATE UNIQUE INDEX \"pages_blocks_content_links_parent_uuid_idx\" ON \"pages_blocks_content_links\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"pages_blocks_content_order_idx\" ON \"pages_blocks_content\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_content_parent_id_idx\" ON \"pages_blocks_content\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_blocks_content_path_idx\" ON \"pages_blocks_content\" USING btree (\"_path\");",
      "CREATE INDEX \"pages_blocks_content_media_links_order_idx\" ON \"pages_blocks_content_media_links\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_content_media_links_parent_id_idx\" ON \"pages_blocks_content_media_links\" USING btree (\"_parent_id\");",
      "CREATE UNIQUE INDEX \"pages_blocks_content_media_links_parent_uuid_idx\" ON \"pages_blocks_content_media_links\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"pages_blocks_content_media_order_idx\" ON \"pages_blocks_content_media\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_content_media_parent_id_idx\" ON \"pages_blocks_content_media\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_blocks_content_media_path_idx\" ON \"pages_blocks_content_media\" USING btree (\"_path\");",
      "CREATE INDEX \"pages_blocks_content_media_media_idx\" ON \"pages_blocks_content_media\" USING btree (\"media_id\");",
      "CREATE INDEX \"pages_blocks_media_order_idx\" ON \"pages_blocks_media\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_media_parent_id_idx\" ON \"pages_blocks_media\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_blocks_media_path_idx\" ON \"pages_blocks_media\" USING btree (\"_path\");",
      "CREATE INDEX \"pages_blocks_media_media_idx\" ON \"pages_blocks_media\" USING btree (\"media_id\");",
      "CREATE INDEX \"pages_blocks_card_grid_cards_order_idx\" ON \"pages_blocks_card_grid_cards\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_card_grid_cards_parent_id_idx\" ON \"pages_blocks_card_grid_cards\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_blocks_card_grid_cards_image_idx\" ON \"pages_blocks_card_grid_cards\" USING btree (\"image_id\");",
      "CREATE UNIQUE INDEX \"pages_blocks_card_grid_cards_parent_uuid_idx\" ON \"pages_blocks_card_grid_cards\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"pages_blocks_card_grid_order_idx\" ON \"pages_blocks_card_grid\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_card_grid_parent_id_idx\" ON \"pages_blocks_card_grid\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_blocks_card_grid_path_idx\" ON \"pages_blocks_card_grid\" USING btree (\"_path\");",
      "CREATE INDEX \"pages_blocks_blockquote_order_idx\" ON \"pages_blocks_blockquote\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_blockquote_parent_id_idx\" ON \"pages_blocks_blockquote\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_blocks_blockquote_path_idx\" ON \"pages_blocks_blockquote\" USING btree (\"_path\");",
      "CREATE INDEX \"pages_blocks_blockquote_image_idx\" ON \"pages_blocks_blockquote\" USING btree (\"image_id\");",
      "CREATE INDEX \"pages_blocks_call_to_action_links_order_idx\" ON \"pages_blocks_call_to_action_links\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_call_to_action_links_parent_id_idx\" ON \"pages_blocks_call_to_action_links\" USING btree (\"_parent_id\");",
      "CREATE UNIQUE INDEX \"pages_blocks_call_to_action_links_parent_uuid_idx\" ON \"pages_blocks_call_to_action_links\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"pages_blocks_call_to_action_order_idx\" ON \"pages_blocks_call_to_action\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_call_to_action_parent_id_idx\" ON \"pages_blocks_call_to_action\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_blocks_call_to_action_path_idx\" ON \"pages_blocks_call_to_action\" USING btree (\"_path\");",
      "CREATE INDEX \"pages_blocks_form_order_idx\" ON \"pages_blocks_form\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_blocks_form_parent_id_idx\" ON \"pages_blocks_form\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_blocks_form_path_idx\" ON \"pages_blocks_form\" USING btree (\"_path\");",
      "CREATE INDEX \"pages_blocks_form_form_idx\" ON \"pages_blocks_form\" USING btree (\"form_id\");",
      "CREATE INDEX \"pages_breadcrumbs_order_idx\" ON \"pages_breadcrumbs\" USING btree (\"_order\");",
      "CREATE INDEX \"pages_breadcrumbs_parent_id_idx\" ON \"pages_breadcrumbs\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"pages_breadcrumbs_doc_idx\" ON \"pages_breadcrumbs\" USING btree (\"doc_id\");",
      "CREATE UNIQUE INDEX \"pages_breadcrumbs_parent_uuid_idx\" ON \"pages_breadcrumbs\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"forms_blocks_checkbox_order_idx\" ON \"forms_blocks_checkbox\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_blocks_checkbox_parent_id_idx\" ON \"forms_blocks_checkbox\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"forms_blocks_checkbox_path_idx\" ON \"forms_blocks_checkbox\" USING btree (\"_path\");",
      "CREATE INDEX \"forms_blocks_email_order_idx\" ON \"forms_blocks_email\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_blocks_email_parent_id_idx\" ON \"forms_blocks_email\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"forms_blocks_email_path_idx\" ON \"forms_blocks_email\" USING btree (\"_path\");",
      "CREATE INDEX \"forms_blocks_message_order_idx\" ON \"forms_blocks_message\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_blocks_message_parent_id_idx\" ON \"forms_blocks_message\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"forms_blocks_message_path_idx\" ON \"forms_blocks_message\" USING btree (\"_path\");",
      "CREATE INDEX \"forms_blocks_number_order_idx\" ON \"forms_blocks_number\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_blocks_number_parent_id_idx\" ON \"forms_blocks_number\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"forms_blocks_number_path_idx\" ON \"forms_blocks_number\" USING btree (\"_path\");",
      "CREATE INDEX \"forms_blocks_select_options_order_idx\" ON \"forms_blocks_select_options\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_blocks_select_options_parent_id_idx\" ON \"forms_blocks_select_options\" USING btree (\"_parent_id\");",
      "CREATE UNIQUE INDEX \"forms_blocks_select_options_parent_uuid_idx\" ON \"forms_blocks_select_options\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"forms_blocks_select_order_idx\" ON \"forms_blocks_select\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_blocks_select_parent_id_idx\" ON \"forms_blocks_select\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"forms_blocks_select_path_idx\" ON \"forms_blocks_select\" USING btree (\"_path\");",
      "CREATE INDEX \"forms_blocks_text_order_idx\" ON \"forms_blocks_text\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_blocks_text_parent_id_idx\" ON \"forms_blocks_text\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"forms_blocks_text_path_idx\" ON \"forms_blocks_text\" USING btree (\"_path\");",
      "CREATE INDEX \"forms_blocks_textarea_order_idx\" ON \"forms_blocks_textarea\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_blocks_textarea_parent_id_idx\" ON \"forms_blocks_textarea\" USING btree (\"_parent_id\");",
      "CREATE INDEX \"forms_blocks_textarea_path_idx\" ON \"forms_blocks_textarea\" USING btree (\"_path\");",
      "CREATE INDEX \"forms_emails_order_idx\" ON \"forms_emails\" USING btree (\"_order\");",
      "CREATE INDEX \"forms_emails_parent_id_idx\" ON \"forms_emails\" USING btree (\"_parent_id\");",
      "CREATE UNIQUE INDEX \"forms_emails_parent_uuid_idx\" ON \"forms_emails\" USING btree (\"_parent_id\",\"_uuid\");",
      "CREATE INDEX \"form_submissions_submission_data_order_idx\" ON \"form_submissions_submission_data\" USING btree (\"_order\");",
      "CREATE INDEX \"form_submissions_submission_data_parent_id_idx\" ON \"form_submissions_submission_data\" USING btree (\"_parent_id\");",
      "CREATE UNIQUE INDEX \"form_submissions_submission_data_parent_uuid_idx\" ON \"form_submissions_submission_data\" USING btree (\"_parent_id\",\"_uuid\");"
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.users_sessions",
        "knownIndexes": [
          "users_sessions_order_idx",
          "users_sessions_parent_id_idx"
        ],
        "mapping": "__payload_row_map_0",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_hero_links",
        "knownIndexes": [
          "pages_hero_links_order_idx",
          "pages_hero_links_parent_id_idx"
        ],
        "mapping": "__payload_row_map_2",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_blocks_content",
        "knownIndexes": [
          "pages_blocks_content_order_idx",
          "pages_blocks_content_parent_id_idx",
          "pages_blocks_content_path_idx"
        ],
        "mapping": "__payload_row_map_4",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "public.pages_blocks_content"
          }
        ],
        "key": "public.pages_blocks_content_links",
        "knownIndexes": [
          "pages_blocks_content_links_order_idx",
          "pages_blocks_content_links_parent_id_idx"
        ],
        "mapping": "__payload_row_map_6",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_blocks_content_media",
        "knownIndexes": [
          "pages_blocks_content_media_order_idx",
          "pages_blocks_content_media_parent_id_idx",
          "pages_blocks_content_media_path_idx",
          "pages_blocks_content_media_media_idx"
        ],
        "mapping": "__payload_row_map_8",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "public.pages_blocks_content_media"
          }
        ],
        "key": "public.pages_blocks_content_media_links",
        "knownIndexes": [
          "pages_blocks_content_media_links_order_idx",
          "pages_blocks_content_media_links_parent_id_idx"
        ],
        "mapping": "__payload_row_map_10",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_blocks_media",
        "knownIndexes": [
          "pages_blocks_media_order_idx",
          "pages_blocks_media_parent_id_idx",
          "pages_blocks_media_path_idx",
          "pages_blocks_media_media_idx"
        ],
        "mapping": "__payload_row_map_12",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_blocks_card_grid",
        "knownIndexes": [
          "pages_blocks_card_grid_order_idx",
          "pages_blocks_card_grid_parent_id_idx",
          "pages_blocks_card_grid_path_idx"
        ],
        "mapping": "__payload_row_map_14",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "public.pages_blocks_card_grid"
          }
        ],
        "key": "public.pages_blocks_card_grid_cards",
        "knownIndexes": [
          "pages_blocks_card_grid_cards_order_idx",
          "pages_blocks_card_grid_cards_parent_id_idx",
          "pages_blocks_card_grid_cards_image_idx"
        ],
        "mapping": "__payload_row_map_16",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_blocks_blockquote",
        "knownIndexes": [
          "pages_blocks_blockquote_order_idx",
          "pages_blocks_blockquote_parent_id_idx",
          "pages_blocks_blockquote_path_idx",
          "pages_blocks_blockquote_image_idx"
        ],
        "mapping": "__payload_row_map_18",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_blocks_call_to_action",
        "knownIndexes": [
          "pages_blocks_call_to_action_order_idx",
          "pages_blocks_call_to_action_parent_id_idx",
          "pages_blocks_call_to_action_path_idx"
        ],
        "mapping": "__payload_row_map_20",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "public.pages_blocks_call_to_action"
          }
        ],
        "key": "public.pages_blocks_call_to_action_links",
        "knownIndexes": [
          "pages_blocks_call_to_action_links_order_idx",
          "pages_blocks_call_to_action_links_parent_id_idx"
        ],
        "mapping": "__payload_row_map_22",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_blocks_form",
        "knownIndexes": [
          "pages_blocks_form_order_idx",
          "pages_blocks_form_parent_id_idx",
          "pages_blocks_form_path_idx",
          "pages_blocks_form_form_idx"
        ],
        "mapping": "__payload_row_map_24",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.pages_breadcrumbs",
        "knownIndexes": [
          "pages_breadcrumbs_order_idx",
          "pages_breadcrumbs_parent_id_idx",
          "pages_breadcrumbs_doc_idx"
        ],
        "mapping": "__payload_row_map_26",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.forms_blocks_checkbox",
        "knownIndexes": [
          "forms_blocks_checkbox_order_idx",
          "forms_blocks_checkbox_parent_id_idx",
          "forms_blocks_checkbox_path_idx"
        ],
        "mapping": "__payload_row_map_28",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.forms_blocks_email",
        "knownIndexes": [
          "forms_blocks_email_order_idx",
          "forms_blocks_email_parent_id_idx",
          "forms_blocks_email_path_idx"
        ],
        "mapping": "__payload_row_map_30",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.forms_blocks_message",
        "knownIndexes": [
          "forms_blocks_message_order_idx",
          "forms_blocks_message_parent_id_idx",
          "forms_blocks_message_path_idx"
        ],
        "mapping": "__payload_row_map_32",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.forms_blocks_number",
        "knownIndexes": [
          "forms_blocks_number_order_idx",
          "forms_blocks_number_parent_id_idx",
          "forms_blocks_number_path_idx"
        ],
        "mapping": "__payload_row_map_34",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.forms_blocks_select",
        "knownIndexes": [
          "forms_blocks_select_order_idx",
          "forms_blocks_select_parent_id_idx",
          "forms_blocks_select_path_idx"
        ],
        "mapping": "__payload_row_map_36",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [
          {
            "column": "_parent_id",
            "target": "public.forms_blocks_select"
          }
        ],
        "key": "public.forms_blocks_select_options",
        "knownIndexes": [
          "forms_blocks_select_options_order_idx",
          "forms_blocks_select_options_parent_id_idx"
        ],
        "mapping": "__payload_row_map_38",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.forms_blocks_text",
        "knownIndexes": [
          "forms_blocks_text_order_idx",
          "forms_blocks_text_parent_id_idx",
          "forms_blocks_text_path_idx"
        ],
        "mapping": "__payload_row_map_40",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.forms_blocks_textarea",
        "knownIndexes": [
          "forms_blocks_textarea_order_idx",
          "forms_blocks_textarea_parent_id_idx",
          "forms_blocks_textarea_path_idx"
        ],
        "mapping": "__payload_row_map_42",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.forms_emails",
        "knownIndexes": [
          "forms_emails_order_idx",
          "forms_emails_parent_id_idx"
        ],
        "mapping": "__payload_row_map_44",
        "schema": "",
        "serialColumns": [
          "id"
        ],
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
          "newType": "serial",
          "oldType": "varchar"
        },
        "foreignKeys": [],
        "key": "public.form_submissions_submission_data",
        "knownIndexes": [
          "form_submissions_submission_data_order_idx",
          "form_submissions_submission_data_parent_id_idx"
        ],
        "mapping": "__payload_row_map_46",
        "schema": "",
        "serialColumns": [
          "id"
        ],
        "temporary": "__payload_rows_47"
      }
    ]
}

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  const schema = payload.db.schemaName ?? ""

  // The conversion reads the columns before it rebuilds, so two Workers
  // booting at once (prodMigrations) could both convert. Payload runs each
  // migration in a transaction: hold a transaction lock until it ends, and a
  // second run waits, then finds _uuid and converts nothing.
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`payload_beta_15_row_ids:${schema}`}))`)

  await migrateSQLRowIDs({
    db,
    plan: { ...plan, tables: plan.tables.map((table) => ({ ...table, schema })) },
  })
}

// One way: Payload ships no reverse conversion, and beta.12 cannot read
// integer row ids, so refuse rather than report a rollback that did not happen.
export async function down(_args: MigrateDownArgs): Promise<void> {
  throw new Error('payload_beta_15 converts row IDs one way and cannot be rolled back. Restore a backup instead.')
}
