import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'EIDRA — Da intenção à execução',
    template: '%s · EIDRA',
  },
  description:
    'EIDRA é uma inteligência artificial original que transforma intenção em execução: agentes especializados, memória em três camadas e planos que viram entregas reais com a sua autorização.',
  applicationName: 'EIDRA',
};

export const viewport: Viewport = {
  themeColor: '#06080b',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen bg-bg font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
