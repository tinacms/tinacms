import { Button } from '@tinacms/ui/components/button';
import { FieldWrapper } from '@tinacms/ui/components/field-wrapper';
import { withoutStoredItemMarks } from '../../core/form/stored-items';
import type { TinaDocument } from '../../core/schema/types';
import { useFieldAddress, useFieldFrame, useFieldValue } from '../../editor';

/**
 * Shows a stored value of the wrong shape read-only, so the document still
 * opens and a save keeps the value as it is (ADR-012). Clear sets `cleared`,
 * the empty value of the field's own editor.
 */
export function UneditableValue({
  problem,
  stored,
  cleared,
}: {
  problem: string;
  /** The value in the file, for a field whose form value wraps it. */
  stored?: unknown;
  cleared: [] | TinaDocument | null;
}) {
  const address = useFieldAddress();
  const [value, setValue] = useFieldValue<unknown>(address);
  const frame = useFieldFrame();

  return (
    <FieldWrapper {...frame}>
      <div
        role='group'
        aria-labelledby={`${address}-label`}
        className='flex flex-col gap-2 rounded-sm border border-dashed p-2'
      >
        <span className='text-sm'>{problem}</span>
        <StoredValue value={stored ?? value} />
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='self-start'
          disabled={frame.disabled || frame.readOnly}
          onClick={() => setValue(cleared)}
        >
          Clear
        </Button>
      </div>
    </FieldWrapper>
  );
}

// The raw stored value, for a value or item the editor keeps but cannot edit.
export function StoredValue({ value }: { value: unknown }) {
  return (
    <pre className='overflow-x-auto rounded-sm bg-muted/50 p-2 text-xs text-muted-foreground'>
      {JSON.stringify(withoutStoredItemMarks(value), null, 2)}
    </pre>
  );
}
