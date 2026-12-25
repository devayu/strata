interface StrataMarkProps {
  variant?: 'light' | 'dark';
  className?: string;
}

/**
 * Pure sheared geometric Strata mark — never wrapped in a rounded-square box.
 * Light variant sits on paper/stone surfaces; dark variant sits on oxblood surfaces.
 */
export function StrataMark({ variant = 'light', className = 'w-6 h-6' }: StrataMarkProps) {
  if (variant === 'dark') {
    return (
      <svg
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <polygon points="5,17 31,4 31,11.5 5,24.5" fill="#FAF6F2" />
        <polygon points="5,26.5 27,15.5 27,22 5,33" fill="#FAF6F2" fillOpacity="0.78" />
        <polygon points="11,32.5 35,20.5 35,27 11,39" fill="#E5481F" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <polygon points="5,17 31,4 31,11.5 5,24.5" fill="#D63F18" />
      <polygon points="5,26.5 27,15.5 27,22 5,33" fill="#D63F18" fillOpacity="0.78" />
      <polygon points="11,32.5 35,20.5 35,27 11,39" fill="#141210" />
    </svg>
  );
}
