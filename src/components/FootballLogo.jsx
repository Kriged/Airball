/**
 * Crisp monochrome white-on-black Football (soccer ball) mark.
 * Solid #000000 disc with #FFFFFF wireframe pentagon, radial seams, and Y-forks.
 * Zero gradients, zero glows, zero <defs> IDs (safe to mount multiple times).
 */
function FootballLogo({ size = 24, className = '', title }) {
  const isDecorative = !title;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className ? `football-logo ${className}` : 'football-logo'}
      role={isDecorative ? undefined : 'img'}
      aria-label={isDecorative ? undefined : title}
      aria-hidden={isDecorative ? 'true' : undefined}
    >
      <circle cx="12" cy="12" r="11.2" fill="#000000" />
      <circle cx="12" cy="12" r="10" stroke="#FFFFFF" strokeWidth="1.75" />
      <polygon
        points="12,7.95 15.85,10.75 14.38,15.28 9.62,15.28 8.15,10.75"
        stroke="#FFFFFF"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <path
        d="M12 7.95L12 4.65M15.85 10.75L18.99 9.73M14.38 15.28L16.32 17.95M9.62 15.28L7.68 17.95M8.15 10.75L5.01 9.73M8.83 2.51L12 4.65L15.17 2.51M20.04 6.06L18.99 9.73L22 12.08M20.14 17.81L16.32 17.95L15.01 21.53M8.99 21.53L7.68 17.95L3.86 17.81M2 12.08L5.01 9.73L3.96 6.06"
        stroke="#FFFFFF"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default FootballLogo;
