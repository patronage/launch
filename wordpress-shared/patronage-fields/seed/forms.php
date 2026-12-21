<?php
/**
 * The demo's two Formidable forms and the form sections that place them,
 * shared by seed.php and seed-forms.php.
 */

/** A Page Builder row. $options override the content model's defaults. */
function patronage_seed_section(string $layout, array $fields, array $options = []): array {
  return ['acf_fc_layout' => $layout] + $fields + [
    'section_options' => $options + [
      'skin' => 'light',
      'width' => 'default',
      'padding_top' => 'md',
      'padding_bottom' => 'md',
      'anchor' => '',
      'hidden' => 0,
    ],
  ];
}

/**
 * Creates a Formidable form with its fields unless one has its key. Field
 * keys start with the form's key, which the theme strips back off (see
 * inc/forms.php). Returns the form ID.
 */
function patronage_seed_form(string $key, string $name, string $submit, string $success, array $fields): int {
  $existing = FrmForm::get_id_by_key($key);
  if ($existing) {
    return (int) $existing;
  }

  $form = FrmForm::create([
    'form_key' => $key,
    'name' => $name,
    'description' => '',
    'status' => 'published',
    'options' => ['submit_value' => $submit, 'success_msg' => $success],
  ]);
  foreach ($fields as $order => $field) {
    $values = FrmFieldsHelper::setup_new_vars($field['type'], $form);
    $values['field_key'] = "{$key}_{$field['name']}";
    $values['name'] = $field['label'];
    $values['required'] = empty($field['required']) ? 0 : 1;
    $values['field_order'] = $order + 1;
    $values['options'] = $field['options'] ?? $values['options'];
    if (isset($field['width'])) {
      $values['field_options']['classes'] = $field['width'];
    }
    FrmField::create($values);
  }
  return (int) $form;
}

/** The Neighborhood Growers forms, as the Payload seed's form-builder forms. */
function patronage_seed_forms(): array {
  // Formidable creates its tables on its first admin request; WP-CLI has none.
  FrmAppController::install();

  $text = fn(string $name, string $label, bool $required = true, string $width = 'frm_full') => [
    'type' => 'text',
    'name' => $name,
    'label' => $label,
    'required' => $required,
    'width' => $width,
  ];
  $email = fn(string $name, string $label) => [
    'type' => 'email',
    'name' => $name,
    'label' => $label,
    'required' => true,
    'width' => 'frm_half',
  ];
  $textarea = fn(string $name, string $label, bool $required = false) => [
    'type' => 'textarea',
    'name' => $name,
    'label' => $label,
    'required' => $required,
  ];
  $select = fn(string $name, string $label, array $options, bool $required = true) => [
    'type' => 'select',
    'name' => $name,
    'label' => $label,
    'options' => $options,
    'required' => $required,
    'width' => 'frm_half',
  ];
  // One box: Formidable saves its one choice when it is ticked.
  $checkbox = fn(string $name, string $label) => [
    'type' => 'checkbox',
    'name' => $name,
    'label' => $label,
    'options' => ['Yes'],
  ];

  return [
    'application' => patronage_seed_form(
      'application',
      'Garden application',
      'Send application',
      'Thanks for applying. A garden mentor will be in touch within two weeks to set up a visit to the lot.',
      [
        $text('name', 'Your name', true, 'frm_half'),
        $email('email', 'Email'),
        $text('lotAddress', 'Lot address or nearest intersection'),
        $select('neighborhood', 'Neighborhood', ['Eastside', 'Mill Creek', 'Riverside', 'Downtown', 'Other']),
        $select('neighbors', 'Neighbors ready to garden', ['1–4', '5–9', '10 or more']),
        $textarea('about', 'Tell us about the lot and who wants to grow there', true),
        $checkbox('permission', "We have, or can get, the owner's permission"),
      ],
    ),
    'volunteer' => patronage_seed_form(
      'volunteer',
      'Volunteer sign-up',
      'Sign up',
      "Thanks for signing up. We'll email you before the next volunteer day.",
      [
        $text('name', 'Your name', true, 'frm_half'),
        $email('email', 'Email'),
        $select('interest', "I'd like to help with", ['Harvest days', 'Mentoring a new garden', 'Seed library', 'Tool share'], false),
        $textarea('note', 'Anything we should know?'),
        $checkbox('newsletter', 'Send me the monthly newsletter'),
      ],
    ),
  ];
}

/**
 * The pages that open with a form section, and that section. The keys are
 * page paths.
 *
 * @param array{application: int, volunteer: int} $forms
 * @return array<string, array>
 */
function patronage_seed_form_section_list(array $forms): array {
  return [
    'apply' => patronage_seed_section('form', ['heading' => '', 'body' => '', 'form_id' => $forms['application']]),
    'get-involved' => patronage_seed_section('form', [
      'heading' => 'Volunteer with us',
      'body' => "<p>Tell us how you'd like to help and we'll match you with a garden.</p>",
      'form_id' => $forms['volunteer'],
    ]),
  ];
}

/**
 * A page's sections as update_field() takes them. Rows are unformatted, so
 * keyed by field key; ACF saves a row keyed by key or by name.
 *
 * ACF keeps which sections an editor disabled or renamed in a record beside
 * the field, by row number. Outside wp-admin, get_field() leaves disabled
 * sections out, and saving its result would delete them. So the record is
 * hidden while the rows load, and its flags go on the rows they belong to.
 */
function patronage_seed_stored_sections(int $id): array {
  $record = get_post_meta($id, '_sections_layout_meta', true) ?: [];

  $hide = fn($value, $object_id, $key) => $key === '_sections_layout_meta' ? [[]] : $value;
  add_filter('get_post_metadata', $hide, 10, 3);
  $rows = get_field('sections', $id, false) ?: [];
  remove_filter('get_post_metadata', $hide, 10);

  foreach ($record['disabled'] ?? [] as $i) {
    $rows[$i]['acf_fc_layout_disabled'] = 1;
  }
  foreach ($record['renamed'] ?? [] as $i => $label) {
    $rows[$i]['acf_fc_layout_custom_label'] = $label;
  }
  return $rows;
}

/**
 * Creates the forms that are missing, and puts each page's form section first
 * where the page has none. The rest of the page is left alone, so this is safe
 * on a site whose pages were seeded before the forms existed.
 */
function patronage_seed_form_sections(): void {
  foreach (patronage_seed_form_section_list(patronage_seed_forms()) as $path => $section) {
    $page = get_page_by_path($path);
    if (!$page) {
      WP_CLI::warning("No {$path} page; skipped its form.");
      continue;
    }

    $rows = patronage_seed_stored_sections($page->ID);
    if (in_array('form', array_column($rows, 'acf_fc_layout'), true)) {
      WP_CLI::log("{$path} already has a form section.");
      continue;
    }

    array_unshift($rows, $section);
    // update_field() unslashes, which would drop the page's own backslashes.
    update_field('sections', wp_slash($rows), $page->ID);
    // A save, so the front end revalidates the page
    // (patronage-headless-revalidate listens for status transitions).
    wp_update_post(['ID' => $page->ID]);
    WP_CLI::log("Added a form section to {$path}.");
  }
}
