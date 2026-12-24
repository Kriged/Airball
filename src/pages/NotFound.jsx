import { Link } from 'react-router-dom';

function NotFound() {
  return (
    <main className="page-layout">
      <section className="page-content not-found-section">
        <div className="container">
          <div className="empty-state not-found-card">
            <div className="not-found-code">
              404
            </div>
            <h1 className="section-title not-found-title">
              Page Not Found
            </h1>
            <p className="empty-state-text not-found-text">
              The scoreboard, team, or fight card you requested does not exist or may have moved.
            </p>
            <div className="not-found-actions">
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
