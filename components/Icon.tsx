import {
  BarChart3,
  Brain,
  CircleDot,
  Code,
  Compass,
  Eye,
  Hammer,
  Mic,
  PenLine,
  Search,
  ShieldCheck,
  Sparkles,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  Sparkles,
  Code,
  PenLine,
  Search,
  ChartBar: BarChart3,
  Workflow,
  Brain,
  Eye,
  Mic,
  Compass,
  Hammer,
  ShieldCheck,
};

export function Icon({
  name,
  size = 18,
  className = '',
  strokeWidth = 1.8,
}: {
  name: string;
  size?: number;
  className?: string;
  strokeWidth?: number;
}) {
  const Component = ICONS[name] ?? CircleDot;
  return <Component size={size} className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
}
