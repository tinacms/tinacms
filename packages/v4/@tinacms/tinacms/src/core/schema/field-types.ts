/**
 * The field types an author can write, by their `type`. Each field plugin adds
 * its own entry, so a custom field gets the same checks as a built-in one:
 *
 *   declare module '@tinacms/tinacms' {
 *     interface FieldTypes {
 *       rating: RatingFieldSchema;
 *     }
 *   }
 */
export interface FieldTypes {}
