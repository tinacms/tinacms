// Every option name in v3's types (`@tinacms/schema-tools`). v3 is frozen, so
// this is a copy. In a v4 node, only these names are reported.
export const V3_OPTIONS = {
  config: new Set(
    'admin authProvider branch build client clientId cmsCallback contentApiUrlOverride documentCreatorCallback formifyCallback localContentPath media repoProvider schema search server telemetry tinaioConfig token ui'.split(
      ' '
    )
  ),
  collection: new Set(
    'defaultItem fields format frontmatterDelimiters frontmatterFormat indexes isAuthCollection isDetached label match name path searchable templates ui yamlMaxLineWidth'.split(
      ' '
    )
  ),
  template: new Set('fields label match name nameOverride ui'.split(' ')),
  field: new Set(
    'accept addItemBehavior collectionFilter collections description experimental___filter fields indexed isBody isTitle label list match maxSearchIndexFieldLength name nameOverride openFormOnCreate optionComponent options parser required searchable templateKey templates toolbarOverride type ui uid uploadDir width'.split(
      ' '
    )
  ),
};

export const V3_FIELD_TYPES = new Set(
  'boolean datetime displayOnly image number object password reference rich-text string'.split(
    ' '
  )
);
