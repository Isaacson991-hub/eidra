export function BrandMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="eidra-mark-gradient" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop stopColor="#C7F86A" />
          <stop offset="0.55" stopColor="#5FE3CF" />
          <stop offset="1" stopColor="#9B8CFF" />
        </linearGradient>
      </defs>
      <path d="M20 2.8 35 11.4v17.2L20 37.2 5 28.6V11.4L20 2.8Z" stroke="url(#eidra-mark-gradient)" strokeWidth="1.7" />
      <path d="M20 10.2 28.3 15v10L20 29.8 11.7 25V15L20 10.2Z" fill="url(#eidra-mark-gradient)" />
      <circle cx="20" cy="20" r="2.5" fill="#07090C" />
      <path d="M20 0v5M20 35v5M0 20h4.8M35.2 20H40" stroke="url(#eidra-mark-gradient)" strokeWidth="1.5" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}

export function Wordmark({ size = 'md', className = '' }: { size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const text = size === 'sm' ? 'text-[17px]' : size === 'lg' ? 'text-2xl' : 'text-[19px]';
  const mark = size === 'sm' ? 22 : size === 'lg' ? 34 : 26;
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <BrandMark size={mark} />
      <span className={`${text} font-semibold tracking-[-0.035em] text-white`}>
        eidra<span className="text-signal">.</span>
      </span>
    </span>
  );
}
