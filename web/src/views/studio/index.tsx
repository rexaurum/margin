import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { StudioAccountsPage } from './Accounts';
import { StudioApprovePage } from './Approve';
import { StudioPostPage } from './Composer';
import { StudioInsightsPage } from './Insights';
import { StudioLibraryPage } from './Library';
import { StudioBulkPage, StudioRepeatPage } from './Plan';
import { StudioPage } from './Posts';
import { StudioCalendarPage } from './StudioCalendar';

const Research = lazy(() => import('./research'));

export default function Studio() {
  return (
    <Routes>
      <Route index element={<StudioPage />} />
      <Route path="calendar" element={<StudioCalendarPage />} />
      <Route path="library" element={<StudioLibraryPage />} />
      <Route path="insights" element={<StudioInsightsPage />} />
      <Route path="research/*" element={<Suspense fallback={<div className="page"><p className="empty" role="status">Loading…</p></div>}><Research /></Suspense>} />
      <Route path="accounts" element={<StudioAccountsPage />} />
      <Route path="approve" element={<StudioApprovePage />} />
      <Route path="bulk" element={<StudioBulkPage />} />
      <Route path="repeat/:id" element={<StudioRepeatPage />} />
      <Route path=":id" element={<StudioPostPage />} />
    </Routes>
  );
}
