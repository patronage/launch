<?php
/**
 * Creates the demo forms and adds the Apply and Get involved form sections
 * where those pages have none, leaving everything else alone. For a site
 * seeded before the forms existed: `pnpm seed:forms`, or on a server
 * `wp eval-file seed-forms.php` with forms.php beside it.
 */

if (!defined('WP_CLI') || !WP_CLI) {
  exit();
}

require_once __DIR__ . '/forms.php';

patronage_seed_form_sections();
