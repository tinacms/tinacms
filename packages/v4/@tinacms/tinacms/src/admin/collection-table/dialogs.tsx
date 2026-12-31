import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tinacms/ui/components/alert-dialog';
import { Button } from '@tinacms/ui/components/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tinacms/ui/components/dialog';
import {
  FieldMessage,
  FieldWrapper,
} from '@tinacms/ui/components/field-wrapper';
import { Input } from '@tinacms/ui/components/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tinacms/ui/components/select';
import { toast } from '@tinacms/ui/components/toast';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import {
  CONTENT_ERROR_MESSAGES,
  ContentError,
  type DocumentReferrer,
} from '../../core/content/contract';
import { isValidFileName, isValidName, nameOf } from '../../core/content/names';
import {
  type ReferrerLookup,
  UnsavedReferrersError,
} from '../../editor/collection-documents';
import { formatAdminRoute } from '../routing';

const GENERIC_FAILURE = 'Something went wrong. Please try again.';
const REFERRER_LIMIT = 10;

/** The sentence under a dialog's box. A `ContentError` already carries the right words. */
const messageOf = (cause: unknown): string => {
  if (cause instanceof Error) return cause.message || GENERIC_FAILURE;
  return GENERIC_FAILURE;
};

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** Where focus goes when a dialog closes. `false` leaves focus alone, for a caller that moves it later. */
export type FocusTarget = () => HTMLElement | null | false;

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const NAME_PATTERN_MESSAGE =
  'Start with a letter or number. Use only letters, numbers, dashes, underscores and dots.';
const NO_TEMPLATE_MESSAGE = 'Choose a template.';

/** What the dialog shows under its box: a sentence, plus the documents that block it. */
interface Refusal {
  message: string;
  blockedBy: DocumentReferrer[];
}

const refusalOf = (cause: unknown): Refusal => {
  if (cause instanceof UnsavedReferrersError) {
    return {
      message: 'Save or discard your unsaved edits to these documents first:',
      blockedBy: cause.referrers,
    };
  }
  return { message: messageOf(cause), blockedBy: [] };
};

function DocumentList({
  referrers,
  onOpen,
}: {
  referrers: readonly DocumentReferrer[];
  onOpen?: () => void;
}) {
  const shown = referrers.slice(0, REFERRER_LIMIT);
  const rest = referrers.length - shown.length;
  return (
    <>
      <ul className='m-0 flex list-none flex-col gap-1.5 p-0'>
        {shown.map((referrer) => {
          const name = referrer.title ? referrer.title : referrer.path;
          return (
            <li
              key={`${referrer.collection}:${referrer.path}`}
              className='flex min-w-0 flex-col'
            >
              {onOpen ? (
                <a
                  href={formatAdminRoute({
                    view: 'document',
                    collection: referrer.collection,
                    path: referrer.path,
                  })}
                  className='truncate underline'
                  onClick={onOpen}
                >
                  {name}
                </a>
              ) : (
                <span className='truncate text-foreground'>{name}</span>
              )}
              {referrer.title ? (
                <span className='truncate text-xs'>{referrer.path}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {rest > 0 ? <p className='m-0'>{`and ${rest} more`}</p> : null}
    </>
  );
}

interface NameDialogProps {
  open: boolean;
  title: string;
  description?: string;
  /** The box's name, such as "File name". */
  label: string;
  placeholder?: string;
  /** What an empty name shows, such as "Enter a file name." */
  emptyMessage: string;
  confirmLabel: string;
  initialName: string;
  /** Fixed text after the box, such as `.mdx`. */
  extension?: string;
  /** Enforce the new-document name pattern. */
  strictName?: boolean;
  /**
   * The templates of a collection that has them, by name and label. The dialog then asks for a
   * template above the name and passes its name to `onSubmit`.
   */
  templates?: { name: string; label: string }[];
  /** Gets the trimmed name. Resolves when the action worked; throws the refusal to show under the box. */
  onSubmit: (name: string, template?: string) => Promise<void>;
  onClose: () => void;
  focusAfter: FocusTarget;
}

function NameForm({
  label,
  placeholder,
  emptyMessage,
  description,
  confirmLabel,
  initialName,
  extension,
  strictName = false,
  templates,
  onSubmit,
  onClose,
}: Pick<
  NameDialogProps,
  | 'label'
  | 'placeholder'
  | 'emptyMessage'
  | 'description'
  | 'confirmLabel'
  | 'initialName'
  | 'extension'
  | 'strictName'
  | 'templates'
  | 'onSubmit'
  | 'onClose'
>) {
  const inputId = useId();
  const errorId = useId();
  const helpId = useId();
  const templateId = useId();
  const templateErrorId = useId();
  const [name, setName] = useState(initialName);
  const [template, setTemplate] = useState<string | null>(null);
  const [templateMessage, setTemplateMessage] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const presses = useRef(0);
  const [shown, setShown] = useState(0);
  const error = refusal === null ? null : refusal.message;
  // The server renamed, so a second press would ask for a path that is gone.
  const renamed = error === CONTENT_ERROR_MESSAGES['draft-left-behind'];
  const nameHelp = templates === undefined ? undefined : description;
  // Without a template select the title and description say what the box asks.
  const labelHidden = templates === undefined;

  // A message remounts on every failed press, so a screen reader announces it again.
  const refuse = (next: Refusal | null, templateText: string | null) => {
    presses.current += 1;
    setShown(presses.current);
    setRefusal(next);
    setTemplateMessage(templateText);
  };

  const problemWith = (trimmed: string): string | null => {
    if (trimmed === '') return emptyMessage;
    if (strictName && !NAME_PATTERN.test(trimmed)) return NAME_PATTERN_MESSAGE;
    const allowed = extension
      ? isValidFileName(`${trimmed}${extension}`, extension)
      : isValidName(trimmed);
    return allowed ? null : new ContentError('invalid-path').message;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const templateMissing = templates !== undefined && template === null;
    const trimmed = name.trim();
    const problem = problemWith(trimmed);
    if (problem !== null || templateMissing) {
      refuse(
        problem === null ? null : { message: problem, blockedBy: [] },
        templateMissing ? NO_TEMPLATE_MESSAGE : null
      );
      return;
    }
    setTemplateMessage(null);
    setBusy(true);
    try {
      await onSubmit(trimmed, template ?? undefined);
      onClose();
    } catch (cause) {
      if (
        templates &&
        cause instanceof ContentError &&
        cause.code === 'invalid-template'
      ) {
        refuse(null, cause.message);
      } else {
        refuse(refusalOf(cause), null);
      }
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className='flex flex-col gap-4 max-md:flex-1'
      noValidate
    >
      <div className='flex flex-col gap-5'>
        {templates ? (
          <FieldWrapper label='Template' htmlFor={templateId} disabled={busy}>
            <Select
              items={templates.map((each) => ({
                value: each.name,
                label: each.label,
              }))}
              value={template}
              disabled={busy}
              onValueChange={(next) => {
                setTemplate(next);
                setTemplateMessage(null);
              }}
            >
              <SelectTrigger
                id={templateId}
                className='w-full'
                aria-invalid={templateMessage === null ? undefined : true}
                aria-describedby={
                  templateMessage === null ? undefined : templateErrorId
                }
              >
                <SelectValue placeholder='Choose a template' />
              </SelectTrigger>
              <SelectContent>
                {templates.map((each) => (
                  <SelectItem key={each.name} value={each.name}>
                    <span className='min-w-0 truncate'>{each.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {templateMessage === null ? null : (
              <FieldMessage key={shown} id={templateErrorId}>
                {templateMessage}
              </FieldMessage>
            )}
          </FieldWrapper>
        ) : null}
        <FieldWrapper
          label={labelHidden ? undefined : label}
          htmlFor={inputId}
          help={nameHelp}
          helpId={helpId}
          disabled={busy}
        >
          <div className='flex items-center gap-1.5'>
            <Input
              id={inputId}
              aria-label={labelHidden ? label : undefined}
              value={name}
              placeholder={placeholder}
              disabled={busy || renamed}
              autoComplete='off'
              spellCheck={false}
              aria-invalid={error === null ? undefined : true}
              aria-describedby={
                error === null
                  ? nameHelp === undefined
                    ? undefined
                    : helpId
                  : errorId
              }
              onChange={(event) => {
                setName(event.target.value);
                setRefusal(null);
              }}
            />
            {extension ? (
              <span className='flex-none font-sans text-base text-muted-foreground'>
                {extension}
              </span>
            ) : null}
          </div>
          {refusal === null ? null : (
            <>
              <FieldMessage key={shown} id={errorId}>
                {refusal.message}
              </FieldMessage>
              {refusal.blockedBy.length === 0 ? null : (
                <div className='flex flex-col gap-1 text-sm text-destructive'>
                  <DocumentList
                    referrers={refusal.blockedBy}
                    onOpen={onClose}
                  />
                </div>
              )}
            </>
          )}
        </FieldWrapper>
      </div>
      <DialogFooter>
        <DialogClose
          render={<Button variant='ghost' className='h-8' disabled={busy} />}
        >
          Cancel
        </DialogClose>
        {renamed ? null : (
          <Button variant='primary' className='h-8' type='submit' busy={busy}>
            {confirmLabel}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

/**
 * A small dialog with one name box: New document, Rename, Duplicate, New folder and Rename folder.
 * The form mounts with the popup, so every opening starts with the prefilled name and no message.
 */
export function NameDialog({
  open,
  title,
  description,
  focusAfter,
  onClose,
  ...form
}: NameDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size='sm'
        closeLabel='Close dialog'
        className='max-md:[--sheet-gap:--spacing(6)]'
        finalFocus={() => focusAfter()}
      >
        <DialogHeader className='max-md:pt-3'>
          <DialogTitle className='pr-10 [overflow-wrap:anywhere]'>
            {title}
          </DialogTitle>
          {description && form.templates === undefined ? (
            <DialogDescription className='max-md:text-base md:text-sm'>
              {description}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <NameForm {...form} description={description} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

interface DeleteDialogProps {
  open: boolean;
  onClose: () => void;
  focusAfter: FocusTarget;
}

type ReferrerState =
  | { status: 'checking' }
  | ({ status: 'ready' } & ReferrerLookup);

function ReferrerNote({ state }: { state: ReferrerState }) {
  if (state.status === 'checking') {
    return <p className='m-0'>Checking which documents link to it…</p>;
  }
  const { referrers, checked, unsavedChecked } = state;
  const unsavedNote = unsavedChecked ? null : (
    <p className='m-0'>Unsaved edits could not be checked.</p>
  );
  if (!checked) {
    return (
      <div className='flex flex-col gap-1'>
        <p className='m-0'>Links to it could not be checked.</p>
        {referrers.length > 0 ? (
          <>
            <p className='m-0'>Unsaved edits that link to it:</p>
            <DocumentList referrers={referrers} />
          </>
        ) : null}
        {unsavedNote}
      </div>
    );
  }
  if (referrers.length === 0) {
    return (
      <div className='flex flex-col gap-1'>
        <p className='m-0'>
          {unsavedChecked
            ? 'No other document links to it.'
            : 'No saved document links to it.'}
        </p>
        {unsavedNote}
      </div>
    );
  }
  return (
    <div className='flex flex-col gap-1'>
      <p className='m-0'>
        {plural(
          referrers.length,
          'document links to it',
          'documents link to it'
        )}
        . They will show a missing reference.
      </p>
      <DocumentList referrers={referrers} />
      {unsavedNote}
    </div>
  );
}

interface DeleteDocumentBodyProps {
  path: string;
  /** The document's name for people, as the table shows it. */
  name: string;
  hasDraft: boolean;
  referrersOf: (path: string) => Promise<ReferrerLookup>;
  deleteDocument: (path: string) => Promise<void>;
  /** Called when the row should leave without a delete, because someone deleted the document already. */
  onGone: () => void;
  onDeleted: () => void;
  onClose: () => void;
}

function DeleteDocumentBody({
  path,
  name,
  hasDraft,
  referrersOf,
  deleteDocument,
  onGone,
  onDeleted,
  onClose,
}: DeleteDocumentBodyProps) {
  const [state, setState] = useState<ReferrerState>({ status: 'checking' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lookup = useRef(referrersOf);
  const fileName = nameOf(path);

  useEffect(() => {
    let current = true;
    lookup.current(path).then((result) => {
      if (current) setState({ status: 'ready', ...result });
    });
    return () => {
      current = false;
    };
  }, [path]);

  const confirm = async () => {
    setBusy(true);
    try {
      await deleteDocument(path);
      onDeleted();
      toast({ tone: 'success', title: `Deleted ${fileName}` });
      onClose();
    } catch (cause) {
      if (cause instanceof ContentError && cause.code === 'not-found') {
        onGone();
        onClose();
        return;
      }
      setError(messageOf(cause));
      setBusy(false);
    }
  };

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{`Delete “${name}”?`}</AlertDialogTitle>
        <AlertDialogDescription render={<div />}>
          <div className='flex flex-col gap-2'>
            <p className='m-0'>{`This deletes ${fileName}. It cannot be undone.`}</p>
            <ReferrerNote state={state} />
            {hasDraft ? (
              <p className='m-0'>Your unsaved edits to it go too.</p>
            ) : null}
          </div>
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error === null ? null : (
        <p role='alert' className='m-0 text-sm text-destructive'>
          {error}
        </p>
      )}
      <AlertDialogFooter>
        <Button variant='ghost' onClick={onClose}>
          Cancel
        </Button>
        <Button variant='destructive' busy={busy} onClick={confirm}>
          Delete
        </Button>
      </AlertDialogFooter>
    </>
  );
}

export function DeleteDocumentDialog({
  open,
  onClose,
  focusAfter,
  ...body
}: DeleteDialogProps & Omit<DeleteDocumentBodyProps, 'onClose'>) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <AlertDialogContent finalFocus={() => focusAfter()}>
        <DeleteDocumentBody {...body} onClose={onClose} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface DeleteFolderBodyProps {
  name: string;
  path: string;
  documentCount: number;
  /** How many documents hold unsaved edits in the folder, unsaved copies included. */
  draftCount: number;
  deleteFolder: (folder: string) => Promise<{ deleted: string[] }>;
  onDeleted: () => void;
  onClose: () => void;
}

function DeleteFolderBody({
  name,
  path,
  documentCount,
  draftCount,
  deleteFolder,
  onDeleted,
  onClose,
}: DeleteFolderBodyProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    try {
      await deleteFolder(path);
      onDeleted();
      toast({ tone: 'success', title: `Deleted ${name}` });
      onClose();
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
    }
  };

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{`Delete “${name}/”?`}</AlertDialogTitle>
        <AlertDialogDescription render={<div />}>
          <div className='flex flex-col gap-2'>
            <p className='m-0'>
              {`This deletes the folder and ${plural(documentCount, 'document', 'documents')} in it. It cannot be undone.`}
            </p>
            {draftCount > 0 ? (
              <p className='m-0'>
                {`Your unsaved edits to ${plural(draftCount, 'document', 'documents')} in it go too.`}
              </p>
            ) : null}
          </div>
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error === null ? null : (
        <p role='alert' className='m-0 text-sm text-destructive'>
          {error}
        </p>
      )}
      <AlertDialogFooter>
        <Button variant='ghost' onClick={onClose}>
          Cancel
        </Button>
        <Button variant='destructive' busy={busy} onClick={confirm}>
          Delete
        </Button>
      </AlertDialogFooter>
    </>
  );
}

export function DeleteFolderDialog({
  open,
  onClose,
  focusAfter,
  ...body
}: DeleteDialogProps & Omit<DeleteFolderBodyProps, 'onClose'>) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <AlertDialogContent finalFocus={() => focusAfter()}>
        <DeleteFolderBody {...body} onClose={onClose} />
      </AlertDialogContent>
    </AlertDialog>
  );
}
