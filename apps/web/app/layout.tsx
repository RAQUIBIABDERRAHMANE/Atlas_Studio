import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'OpenBot WebFactory', template: '%s — OpenBot WebFactory' },
  description: 'AI-powered website creation, preview, deployment and publishing platform.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
