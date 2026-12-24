import { type FieldAddress, toFieldAddress } from '../core/field/address';
import { ABSENT_OBJECT_KEY } from '../core/form/absent';
import type { FieldEquality } from '../core/form/compare';
import { TEMPLATE_KEY } from '../core/schema/children';
import {
  isRichTextEmpty,
  isRichTextValue,
} from '../plugins/fields/rich-text/rich-text-field.schema';
import { isRecord } from '../utils/is-record';
import type { FormValues } from './form-store';
import type { CopyFit } from './template-fit';

/** A waiting copy as the form sees it: values and the file values it was typed on. */
export interface WaitingCopy {
  readonly values: FormValues;
  readonly baseline: FormValues;
  readonly leftover?: boolean;
  readonly new?: true;
  readonly cause?: 'conflict';
}

export interface ResumeResult {
  readonly values: FormValues;
  /** The waiting list after Resume: every value that did not go into the form. */
  readonly copies: WaitingCopy[];
  /** True when Resume swapped the newest leftover copy with the form. */
  readonly swapped: boolean;
}

const addressesOf = (...sets: FormValues[]) =>
  [...new Set(sets.flatMap((set) => Object.keys(set)))] as FieldAddress[];

const changed = (
  equal: FieldEquality,
  now: FormValues,
  before: FormValues
): FieldAddress[] =>
  addressesOf(now, before).filter(
    (address) => !equal(address, now[address], before[address])
  );

const leftoverOf = (
  document: FormValues,
  lost: Record<string, unknown>
): WaitingCopy[] =>
  Object.keys(lost).length === 0
    ? []
    : [
        {
          values: { ...document, ...lost } as FormValues,
          baseline: document,
          leftover: true,
        },
      ];

const isBlank = (value: unknown): boolean => {
  if (value === undefined || value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isRichTextValue(value)) return isRichTextEmpty(value);
  if (!isRecord(value)) return false;
  return Object.entries(value).every(
    ([key, nested]) => key === ABSENT_OBJECT_KEY || isBlank(nested)
  );
};

// A new document's copy has an empty baseline, so its edits are the fields that
// are not blank. `_template` is never one.
const typedInNew = (copy: WaitingCopy): FieldAddress[] =>
  addressesOf(copy.values).filter(
    (address) => address !== TEMPLATE_KEY && !isBlank(copy.values[address])
  );

/** The fields a copy changed, split by whether the document's template can hold them. */
export const editsOf = (
  copy: WaitingCopy,
  equal: FieldEquality,
  fits: CopyFit
) => {
  const all = copy.new
    ? typedInNew(copy)
    : changed(equal, copy.values, copy.baseline);
  return {
    fitting: all.filter((address) => fits(copy, address)),
    unfit: all.filter((address) => !fits(copy, address)),
  };
};

/** True when Resume has nothing to take from a copy that does hold edits. */
export const holdsOnlyUnfit = (
  copy: WaitingCopy,
  equal: FieldEquality,
  fits: CopyFit
) => {
  const { fitting, unfit } = editsOf(copy, equal, fits);
  return fitting.length === 0 && unfit.length > 0;
};

/**
 * The part of a copy that Resume leaves waiting. It holds the edits the template
 * cannot take, on their own baseline. It drops `cause`, because Resume answers
 * the conflict.
 */
export const unfitPartOf = (
  copy: WaitingCopy,
  equal: FieldEquality,
  fits: CopyFit
): WaitingCopy | undefined => {
  const { unfit } = editsOf(copy, equal, fits);
  if (unfit.length === 0) return undefined;
  const { cause: _answered, ...kept } = copy;
  const values = { ...copy.baseline };
  // A new document's copy names its template in its values only.
  const template = toFieldAddress(TEMPLATE_KEY);
  if (copy.new && template in copy.values) {
    values[template] = copy.values[template];
  }
  for (const address of unfit) values[address] = copy.values[address];
  return { ...kept, values };
};

/**
 * What Resume puts in the form. Highest precedence first: what the form holds now
 * (typed since opening), the newest waiting copy, older copies, then the file.
 * Every value that loses and differs from the winner stays in a leftover copy.
 * When the newest copy is a leftover, Resume swaps that one copy with what the
 * form holds and leaves the older copies where they are.
 *
 * Only edits the document's template can hold take part (`fits`). The others
 * stay in waiting copies, ahead of the leftovers.
 */
export function resumeWaiting({
  document,
  current,
  copies,
  equal,
  fits,
}: {
  document: FormValues;
  current: FormValues;
  copies: readonly WaitingCopy[];
  equal: FieldEquality;
  fits: CopyFit;
}): ResumeResult {
  const newest = copies.findLast((copy) => !holdsOnlyUnfit(copy, equal, fits));
  const unfitParts = (of: readonly WaitingCopy[]) =>
    of.flatMap((copy) => {
      if (holdsOnlyUnfit(copy, equal, fits)) return [copy];
      return unfitPartOf(copy, equal, fits) ?? [];
    });
  if (newest?.leftover) {
    const values = { ...current };
    const displaced: Record<string, unknown> = {};
    for (const address of editsOf(newest, equal, fits).fitting) {
      if (equal(address, current[address], newest.values[address])) continue;
      values[address] = newest.values[address];
      if (!equal(address, current[address], document[address])) {
        displaced[address] = current[address];
      }
    }
    const unfit = unfitPartOf(newest, equal, fits);
    return {
      values,
      copies: [
        ...copies.flatMap((copy) => (copy === newest ? (unfit ?? []) : [copy])),
        ...leftoverOf(document, displaced),
      ],
      swapped: true,
    };
  }
  const values = { ...document };
  for (const copy of copies) {
    for (const address of editsOf(copy, equal, fits).fitting) {
      values[address] = copy.values[address];
    }
  }
  for (const address of changed(equal, current, document)) {
    values[address] = current[address];
  }
  const leftovers = copies.flatMap((copy) => {
    const lost: Record<string, unknown> = {};
    for (const address of editsOf(copy, equal, fits).fitting) {
      if (!equal(address, copy.values[address], values[address])) {
        lost[address] = copy.values[address];
      }
    }
    return leftoverOf(document, lost);
  });
  return {
    values,
    copies: [...unfitParts(copies), ...leftovers],
    swapped: false,
  };
}
