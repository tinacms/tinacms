---
'@tinacms/tinacms': patch
---

An object field that a file does not state is now held as an absent skeleton in the form, so removing or moving a list item no longer shows the removed item's values in the next item.

- An unstated subfield of a loaded object holds `null`, not the field's default. A save no longer adds those keys to the file.
- An object inside a list that the editor changes while a save runs stays absent until the next save.
- Browser drafts from before this change are discarded on load.
