import type {
  SaveProgressProps,
  UploadBarProps,
} from '@tinacms/ui/components/save-progress';

/** Every look of the Save progress card, for the design sign-off and the render test. */
export const saveProgressStates: { name: string; props: SaveProgressProps }[] =
  [
    { name: 'corner', props: { placement: 'corner' } },
    {
      name: 'corner with a count',
      props: { placement: 'corner', children: 'Saving 3 documents…' },
    },
    // Used once the maximised form and form bar exist.
    { name: 'above the form bar', props: { placement: 'above-form-bar' } },
  ];

/** Every look of the Uploads bar, for the design sign-off and the render test. */
export const uploadBarStates: { name: string; props: UploadBarProps }[] = [
  {
    name: 'a batch',
    props: { words: 'Uploading 3 files', detail: '2 of 3', percent: 50 },
  },
  {
    name: 'one file',
    props: { words: 'Uploading cat.png', detail: '40%', percent: 40 },
  },
  {
    name: 'one file with no progress yet',
    props: { words: 'Uploading cat.png', percent: 0 },
  },
  {
    name: 'a failure',
    props: {
      words: "1 of 3 files couldn't upload",
      failed: true,
      onDismiss: () => {},
    },
  },
  {
    name: 'in a stack',
    props: {
      placement: 'stack',
      words: 'Uploading 3 files',
      detail: '2 of 3',
      percent: 50,
    },
  },
];
