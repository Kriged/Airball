import './LoadingState.css';

function staggerStyle(index) {
  return { '--skel-i': Math.min(index, 5) };
}

function SkelBlock({ width = '100%', height = 12, radius, index = 0, className = '' }) {
  return (
    <span
      className={className ? `airball-skel-block ${className}` : 'airball-skel-block'}
      style={{
        width,
        height,
        borderRadius: radius,
        ...staggerStyle(index),
      }}
      aria-hidden="true"
    />
  );
}

export function LoadingSpinner({ size = 18, label, className = '' }) {
  const style = size ? { width: size, height: size } : undefined;
  if (label) {
    return (
      <span
        className={className ? `airball-spinner ${className}` : 'airball-spinner'}
        style={style}
        role="status"
        aria-label={label}
      />
    );
  }
  return (
    <span
      className={className ? `airball-spinner ${className}` : 'airball-spinner'}
      style={style}
      aria-hidden="true"
    />
  );
}

export function LoadingRail({ tone = 'mono', fixed = false, className = '' }) {
  const railClasses = [
    'airball-rail',
    tone === 'football' ? 'is-football' : '',
    fixed ? 'is-fixed' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <div className={railClasses} aria-hidden="true">
      <span className="airball-rail-bar" />
    </div>
  );
}

function GamesGridSkeleton({ count }) {
  return (
    <div className="airball-skel-games-grid" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div className="airball-skel-game-card" key={i}>
          <div className="airball-skel-row">
            <SkelBlock width="38%" height={10} index={i} />
            <SkelBlock width={54} height={18} radius={6} index={i} />
          </div>
          <div className="airball-skel-divider" />
          <div className="airball-skel-row">
            <div className="airball-skel-team">
              <SkelBlock width={30} height={30} radius={8} index={i} />
              <SkelBlock width="58%" height={14} index={i} />
            </div>
            <SkelBlock width={36} height={22} index={i} />
          </div>
          <div className="airball-skel-row">
            <div className="airball-skel-team">
              <SkelBlock width={30} height={30} radius={8} index={i} />
              <SkelBlock width="48%" height={14} index={i} />
            </div>
            <SkelBlock width={36} height={22} index={i} />
          </div>
          <div className="airball-skel-divider" />
          <div className="airball-skel-row">
            <SkelBlock width="42%" height={10} index={i} />
            <SkelBlock width={62} height={12} index={i} />
          </div>
        </div>
      ))}
    </div>
  );
}

function CardStripSkeleton({ count }) {
  return (
    <div className="airball-skel-card-strip" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div className="airball-skel-strip-card" key={i}>
          <div className="airball-skel-row">
            <SkelBlock width="44%" height={9} index={i} />
            <SkelBlock width={38} height={14} radius={4} index={i} />
          </div>
          <div className="airball-skel-row">
            <div className="airball-skel-team">
              <SkelBlock width={22} height={22} radius={6} index={i} />
              <SkelBlock width="54%" height={12} index={i} />
            </div>
            <SkelBlock width={24} height={16} index={i} />
          </div>
          <div className="airball-skel-row">
            <div className="airball-skel-team">
              <SkelBlock width={22} height={22} radius={6} index={i} />
              <SkelBlock width="46%" height={12} index={i} />
            </div>
            <SkelBlock width={24} height={16} index={i} />
          </div>
        </div>
      ))}
    </div>
  );
}

function TableSkeleton({ count }) {
  return (
    <div className="airball-skel-table" aria-hidden="true">
      <div className="airball-skel-table-row is-head">
        <SkelBlock width={18} height={9} index={0} />
        <SkelBlock width="34%" height={9} index={0} />
        <SkelBlock width="70%" height={9} index={0} />
        <SkelBlock width="70%" height={9} index={0} />
        <SkelBlock width="70%" height={9} index={0} className="airball-skel-table-col-extra" />
        <SkelBlock width="70%" height={9} index={0} className="airball-skel-table-col-extra" />
      </div>
      {Array.from({ length: count }).map((_, i) => (
        <div className="airball-skel-table-row" key={i}>
          <SkelBlock width={22} height={18} radius={5} index={i} />
          <div className="airball-skel-team">
            <SkelBlock width={24} height={24} radius={6} index={i} />
            <SkelBlock width={i % 2 === 0 ? '62%' : '48%'} height={12} index={i} />
          </div>
          <SkelBlock width="68%" height={12} index={i} />
          <SkelBlock width="60%" height={12} index={i} />
          <SkelBlock width="72%" height={12} index={i} className="airball-skel-table-col-extra" />
          <SkelBlock width="58%" height={12} index={i} className="airball-skel-table-col-extra" />
        </div>
      ))}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="airball-skel-detail" aria-hidden="true">
      <div className="airball-skel-hero">
        <div className="airball-skel-hero-side">
          <SkelBlock width={52} height={52} radius={12} index={0} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
            <SkelBlock width="64%" height={16} index={0} />
            <SkelBlock width="36%" height={11} index={0} />
          </div>
        </div>
        <div className="airball-skel-hero-center">
          <SkelBlock width={96} height={34} radius={8} index={1} />
          <SkelBlock width={68} height={12} index={1} />
        </div>
        <div className="airball-skel-hero-side is-right">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, flex: 1 }}>
            <SkelBlock width="64%" height={16} index={2} />
            <SkelBlock width="36%" height={11} index={2} />
          </div>
          <SkelBlock width={52} height={52} radius={12} index={2} />
        </div>
      </div>
      <div className="airball-skel-panels">
        {[0, 1].map((panel) => (
          <div className="airball-skel-panel" key={panel}>
            <SkelBlock width="42%" height={13} index={panel} />
            <div className="airball-skel-divider" />
            {Array.from({ length: 5 }).map((_, row) => (
              <div className="airball-skel-row" key={row}>
                <SkelBlock width={row % 2 === 0 ? '48%' : '36%'} height={11} index={panel + row} />
                <SkelBlock width="24%" height={11} index={panel + row} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function TeamDetailSkeleton() {
  return (
    <div className="airball-skel-team-detail" aria-hidden="true">
      <div className="airball-skel-team-banner">
        <SkelBlock width={56} height={56} radius={12} index={0} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
          <SkelBlock width="40%" height={20} index={0} />
          <SkelBlock width="28%" height={12} index={1} />
        </div>
      </div>
      <div className="airball-skel-kpi-grid">
        {Array.from({ length: 4 }).map((_, i) => (
          <div className="airball-skel-kpi" key={i}>
            <SkelBlock width="52%" height={10} index={i} />
            <SkelBlock width="68%" height={22} index={i} />
          </div>
        ))}
      </div>
      <TableSkeleton count={5} />
    </div>
  );
}

function CompareSkeleton({ count }) {
  return (
    <div className="airball-skel-compare" aria-hidden="true">
      <div className="airball-skel-compare-head">
        <div className="airball-skel-hero-side">
          <SkelBlock width={48} height={48} radius={12} index={0} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, flex: 1 }}>
            <SkelBlock width="66%" height={14} index={0} />
            <SkelBlock width="38%" height={10} index={0} />
          </div>
        </div>
        <SkelBlock width={34} height={24} radius={6} index={1} />
        <div className="airball-skel-hero-side is-right">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 7, flex: 1 }}>
            <SkelBlock width="66%" height={14} index={2} />
            <SkelBlock width="38%" height={10} index={2} />
          </div>
          <SkelBlock width={48} height={48} radius={12} index={2} />
        </div>
      </div>
      {Array.from({ length: count }).map((_, i) => (
        <div className="airball-skel-tape-row" key={i}>
          <SkelBlock width="100%" height={12} index={i} />
          <SkelBlock width="100%" height={10} radius={9999} index={i} />
          <SkelBlock width="100%" height={12} index={i} />
        </div>
      ))}
    </div>
  );
}

function RouteBarSkeleton({ tone }) {
  return (
    <div className="airball-skel-route" aria-hidden="true">
      <LoadingRail tone={tone} fixed />
      <div className="airball-skel-row">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
          <SkelBlock width="24%" height={22} index={0} />
          <SkelBlock width="42%" height={12} index={1} />
        </div>
        <SkelBlock width={140} height={36} radius={10} index={1} />
      </div>
      <div className="airball-skel-panels">
        <div className="airball-skel-panel">
          <SkelBlock width="46%" height={12} index={1} />
          <SkelBlock width="100%" height={84} radius={10} index={2} />
          <SkelBlock width="100%" height={84} radius={10} index={3} />
        </div>
        <div className="airball-skel-panel">
          <SkelBlock width="38%" height={12} index={2} />
          <SkelBlock width="100%" height={180} radius={10} index={3} />
        </div>
      </div>
    </div>
  );
}

function LoadingState({
  variant = 'games-grid',
  count = 6,
  label = 'Loading...',
  showLabel = true,
  tone = 'mono',
  className = '',
}) {
  const classes = [
    'airball-loading',
    `airball-loading--${variant}`,
    tone === 'football' ? 'is-football' : '',
    className,
  ].filter(Boolean).join(' ');

  if (variant === 'inline') {
    return (
      <div className={classes} role="status" aria-busy="true" aria-live="polite">
        <LoadingSpinner size={18} />
        {showLabel ? <span>{label}</span> : <span className="airball-sr-only">{label}</span>}
      </div>
    );
  }

  let body = null;
  if (variant === 'games-grid') body = <GamesGridSkeleton count={count} />;
  else if (variant === 'card-strip') body = <CardStripSkeleton count={count} />;
  else if (variant === 'table') body = <TableSkeleton count={count} />;
  else if (variant === 'detail') body = <DetailSkeleton />;
  else if (variant === 'team-detail') body = <TeamDetailSkeleton />;
  else if (variant === 'compare') body = <CompareSkeleton count={count} />;
  else if (variant === 'route-bar') body = <RouteBarSkeleton tone={tone} />;

  return (
    <div className={classes} role="status" aria-busy="true" aria-live="polite">
      {body}
      {showLabel ? (
        <span className="airball-loading-caption">{label}</span>
      ) : (
        <span className="airball-sr-only">{label}</span>
      )}
    </div>
  );
}

export default LoadingState;
