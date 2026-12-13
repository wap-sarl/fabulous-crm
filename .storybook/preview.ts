import type { Preview } from '@storybook/react-vite';
import '../src/styles.css';

/** The theme of the CRM, and a page of docs for every component; the toolbar switches the appearance. */
const preview: Preview = {
  parameters: {
    layout: 'padded',
    backgrounds: { disable: true },
  },
  globalTypes: {
    theme: {
      description: 'Apparence',
      toolbar: {
        icon: 'mirror',
        items: [
          { value: 'light', title: 'Clair' },
          { value: 'dark', title: 'Sombre' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'light' },
  decorators: [
    (Story, context) => {
      document.documentElement.classList.toggle('dark', context.globals.theme === 'dark');
      return Story();
    },
  ],
  tags: ['autodocs'],
};

export default preview;
