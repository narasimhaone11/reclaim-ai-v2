import type { SVGProps } from 'react';

interface ReclaimLogoProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

/**
 * Original lightweight vector emblem combining a precision search lens
 * with a converging recovery return arc.
 */
export function ReclaimLogo({ size = 28, className = '', ...props }: ReclaimLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <circle
        cx="14"
        cy="14"
        r="9.25"
        stroke="#087F73"
        strokeWidth="2"
      />
      <path
        d="M20.75 20.75L27 27"
        stroke="#102421"
        strokeWidth="2.25"
        strokeLinecap="round"
      />
      <path
        d="M9.75 14.25L12.75 17.25L18.5 11.25"
        stroke="#087F73"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14 4.75C16.7 4.75 19.15 5.9 20.85 7.75"
        stroke="#D97706"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
