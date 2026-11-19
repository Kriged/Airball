import { Link } from 'react-router-dom';

function NotFound() {
  return (
    <main className="page-layout">
      <section className="page-content" style={{ paddingTop: 'calc(var(--nav-height) + 72px)', paddingBottom: '88px' }}>
        <div className="container">
          <div
            className="empty-state"
            style={{
              maxWidth: '580px',
              margin: '0 auto',
              padding: '52px 32px',
              background: 'var(--court-card)',
              border: '1px solid var(--court-border)',
              borderRadius: 'var(--radius-lg)',
            }}
          >
            <div
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '3.25rem',
                fontWeight: 800,
                letterSpacing: '-0.04em',
                color: 'var(--text-primary)',
                lineHeight: 1,
                marginBottom: '12px',
              }}
            >
              404
            </div>
            <h1 className="section-title" style={{ fontSize: '1.6rem', marginBottom: '10px' }}>
              Page Not Found
            </h1>
            <p className="empty-state-text" style={{ marginBottom: '28px', color: 'var(--text-secondary)' }}>
              The scoreboard, team, or fight card you requested does not exist or may have moved.
            </p>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <Link to="/nba" className="filter-tab active">
                NBA Match Center
              </Link>
              <Link to="/nfl" className="filter-tab">
                NFL Match Center
              </Link>
              <Link to="/ufc" className="filter-tab">
                UFC Fight Center
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

export default NotFound;
