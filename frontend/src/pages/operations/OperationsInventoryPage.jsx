import { useState } from 'react';

import InventoryPanel from '../../components/operations/InventoryPanel.jsx';
import PortalLoginsDrawer from '../../components/operations/PortalLoginsDrawer.jsx';
import StockCheckDrawer from '../../components/operations/StockCheckDrawer.jsx';
import FittedReviewDrawer from '../../components/operations/FittedReviewDrawer.jsx';
import SyncMenu from '../../components/operations/SyncMenu.jsx';
import ShezzSyncDrawer from '../../components/operations/ShezzSyncDrawer.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';

export default function OperationsInventoryPage() {
  useDocumentTitle('Inventory');
  const [syncing, setSyncing] = useState(null);
  const [version, setVersion] = useState(0);

  return (
    <>
      <InventoryPanel key={version} headerExtra={<SyncMenu onPick={setSyncing} />} />
      {syncing === 'check' ? <StockCheckDrawer onClose={() => setSyncing(null)} onDone={() => setVersion((current) => current + 1)} /> : null}
      {syncing === 'fitted' ? <FittedReviewDrawer onClose={() => setSyncing(null)} onDone={() => setVersion((current) => current + 1)} /> : null}
      {syncing === 'logins' ? <PortalLoginsDrawer onClose={() => setSyncing(null)} onDone={() => setVersion((current) => current + 1)} /> : null}
      {syncing && syncing !== 'check' && syncing !== 'fitted' && syncing !== 'logins' ? <ShezzSyncDrawer source={syncing} onClose={() => setSyncing(null)} onDone={() => setVersion((current) => current + 1)} /> : null}
    </>
  );
}
