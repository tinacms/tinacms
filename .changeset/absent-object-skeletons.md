---
'@tinacms/tinacms': minor
---

An object field that a file does not state is now held as an absent skeleton in the form, so removing or moving a list item no longer shows the removed item's values in the next item.

- An unstated subfield of a loaded object holds `null`, not the field's default. A save no longer adds those keys to the file.
- A list that the editor changes while a save runs keeps its objects absent until the next save.
- Browser drafts from before this change are discarded on load.
- A schema with a field named `_template` or `__tina_absent__` now fails at startup with the `field-name-reserved` error. Rename the field.
- A field descriptor's `serialize` can return `undefined`, which leaves the key out of the saved file. Its return type is now `TStored | undefined`.
