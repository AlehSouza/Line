import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { DialogHost } from '@/components/Dialogs';
import { TooltipHost } from '@/components/Tooltip';
import { crashBootScript } from '@/lib/crashBoot';
import { liteBootScript } from '@/lib/liteBoot';
import { themeBootScript } from '@/lib/theme';

export const metadata: Metadata = {
  title: 'Line',
  description: 'Converse com sua galera: servidores, canais e mensagens privadas.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: crashBootScript }} />
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
        <script dangerouslySetInnerHTML={{ __html: liteBootScript }} />
      </head>
      <body>
        {children}
        <DialogHost />
        <TooltipHost />
      </body>
    </html>
  );
}
