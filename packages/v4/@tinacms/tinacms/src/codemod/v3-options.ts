// A copy of the option names in v3's types (`@tinacms/schema-tools`), which are
// frozen. In a v4 node, the report names only these.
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
};

export const V3_FIELD_TYPES = new Set(
  'boolean datetime displayOnly image number object password reference rich-text string'.split(
    ' '
  )
);
