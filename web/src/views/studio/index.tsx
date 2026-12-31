import { Route, Routes } from 'react-router-dom';
import { StudioAccountsPage } from './Accounts';
import { StudioPostPage } from './Composer';
import { StudioInsightsPage } from './Insights';
import { StudioLibraryPage } from './Library';
import { StudioBulkPage, StudioRepeatPage } from './Plan';
import { StudioPage } from './Posts';
import { StudioCalendarPage } from './StudioCalendar';

export default function Studio() {
  return (
    <Routes>
      <Route index element={<StudioPage />} />
      <Route path="calendar" element={<StudioCalendarPage />} />
      <Route path="library" element={<StudioLibraryPage />} />
      <Route path="insights" element={<StudioInsightsPage />} />
      <Route path="accounts" element={<StudioAccountsPage />} />
      <Route path="bulk" element={<StudioBulkPage />} />
      <Route path="repeat/:id" element={<StudioRepeatPage />} />
      <Route path=":id" element={<StudioPostPage />} />
    </Routes>
  );
}
