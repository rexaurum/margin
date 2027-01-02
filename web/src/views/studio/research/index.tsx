import { Route, Routes } from 'react-router-dom';
import { CreatorsPage } from './Creators';
import { DiscoverPage } from './Discover';
import { IdeaPage, IdeasPage } from './Ideas';
import { SetupPage } from './Setup';
import { ReportPage, ReportsPage, TodayPage } from './Today';
import { ToolsPage } from './Tools';

/** Content Intelligence: what to make next, and why */
export default function ResearchRoutes() {
  return <Routes><Route index element={<TodayPage />} /><Route path="discover" element={<DiscoverPage />} /><Route path="creators" element={<CreatorsPage />} /><Route path="ideas" element={<IdeasPage />} /><Route path="ideas/:id" element={<IdeaPage />} /><Route path="tools" element={<ToolsPage />} /><Route path="setup" element={<SetupPage />} /><Route path="reports" element={<ReportsPage />} /><Route path="reports/:id" element={<ReportPage />} /></Routes>;
}
