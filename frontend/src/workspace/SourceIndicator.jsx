import { Link } from 'react-router-dom';
import { FolderIcon } from '../components/icons.jsx';
import { useWorkspace } from './WorkspaceProvider.jsx';
import { sourceLabel } from './workspace.js';

// A small chip that says which uploaded file a page shows. The source itself is
// chosen in Settings → Data Source; connected data needs no indicator.
export default function SourceIndicator() {
  const { uploaded, workspace, source } = useWorkspace();
  if (!uploaded) return null;
  const label = sourceLabel(source ?? { id: workspace.sourceId });
  return <Link className="source-indicator" to="/settings#data-source" title={`Uploaded file: ${label}. Change in Settings → Data Source.`}>
    <FolderIcon width={13} height={13} aria-hidden="true" /><span>Uploaded file</span><strong>{label}</strong>
  </Link>;
}
