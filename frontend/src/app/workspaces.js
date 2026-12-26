import {
  adminGroups,
  adminNavigationItems,
  managerGroups,
  managerNavigationItems,
  operationsGroups,
  operationsNavigationItems,
  salespersonGroups,
  salespersonNavigationItems,
  salespersonTabs,
  technicianGroups,
  technicianNavigationItems,
  technicianTabs,
} from './navigation.js';

/**
 * One workspace definition per role interface. Layout, sidebar, topbar and page
 * headings all read from here so the admin and operations areas stay visually
 * consistent without duplicating shell code.
 */
const adminPages = [
  { match: /^\/admin\/?$/, title: 'Business overview', description: 'A clear view of the records and activity currently available in TrackMaster Hub.' },
  { match: /^\/admin\/customers/, title: 'Customers', description: 'Search and review customer records stored in the business database.' },
  { match: /^\/admin\/follow-ups/, title: 'Follow-ups', description: 'Review customer follow-up work recorded by the team.' },
  { match: /^\/admin\/messages/, title: 'WhatsApp messages', description: '', hideHeader: true },
  { match: /^\/admin\/monthly-sales/, title: 'Monthly sales', description: 'How many sales each salesperson made every month, with their value and the totals.' },
  { match: /^\/admin\/quotations/, title: 'Quotations', description: 'Priced offers given to customers, how long each one holds, and what the customer answered.' },
  { match: /^\/admin\/sales/, title: 'Sales', description: 'Every sale, price approvals waiting for a decision, and renewals coming due.' },
  { match: /^\/admin\/operations/, title: 'Operations queue', description: 'Installation work items, technician assignment and station-level stock allocation.' },
  { match: /^\/admin\/record-installation/, title: 'Record an installation', description: '', hideHeader: true },
  { match: /^\/admin\/inventory/, title: 'Inventory', description: 'Device stock by IMEI and SIM stock held at each station.' },
  { match: /^\/admin\/transfers/, title: 'Removal transfer', description: 'Moving a device from one vehicle to another in a single job.' },
  { match: /^\/admin\/removals/, title: 'Removals', description: 'Devices to be taken off vehicles, and who is doing it.' },
  { match: /^\/admin\/pending-installations/, title: 'Pending installations', description: 'Sold vehicles that are not installed yet, oldest first.' },
  { match: /^\/admin\/import/, title: 'Customer import', description: 'Bring existing customers and vehicles in from an Excel or CSV file, with a preview before anything is saved.' },
  { match: /^\/admin\/certificates/, title: 'Certificates', description: 'Issue, reissue and cancel vehicle tracker certificates, with the full history.' },
  { match: /^\/admin\/vehicles\/[^/]+/, title: 'Vehicle profile', description: 'Customer, device, engine kill and every installation record for one vehicle.' },
  { match: /^\/admin\/vehicles/, title: 'Vehicles', description: 'Every installed vehicle with its live Active or Inactive status from the tracking server.' },
  { match: /^\/admin\/calls/, title: 'Call logs', description: 'Robocall results received from the call provider.' },
  { match: /^\/admin\/complaints/, title: 'Complaints', description: 'Recorded service tickets and their resolution progress.' },
  { match: /^\/admin\/sales-performance/, title: 'Sales performance', description: 'Revenue by salesperson for the period you choose, with completed and pending sales, agent commissions and open hot leads.' },
  { match: /^\/admin\/reports/, title: 'Reports', description: 'Business summaries will be available as verified records are collected.' },
  { match: /^\/admin\/pricing/, title: 'Pricing', description: 'The package rates every installation quote starts from.' },
  { match: /^\/admin\/refunds/, title: 'Refunds', description: 'Refund requests from Operations, waiting for your approval.' },
  { match: /^\/admin\/approvals/, title: 'Price approvals', description: 'Installations quoted below the package rate, waiting on your decision.' },
  { match: /^\/admin\/money/, title: 'Money records', description: 'Invoices, part payments and outstanding balances recorded by the business.' },
  { match: /^\/admin\/technician-payments/, title: 'Technician payments', description: 'Installation rates, approved earnings and every payment made to a technician.' },
  { match: /^\/admin\/users/, title: 'User access', description: 'Create and review accounts for Admin, Salesperson, Manager and Operations roles.' },
  { match: /^\/admin\/activity/, title: 'Activity log', description: 'A trace of changes recorded by the backend.' },
  { match: /^\/admin\/settings/, title: 'Settings', description: 'Workspace access and service health.' },
];

const operationsPages = [
  { match: /^\/operations\/?$/, title: 'Today', description: 'What needs doing now.' },
  { match: /^\/operations\/queue/, title: 'Work queue', description: 'Installation and follow-up work pushed by the sales team, ready for assignment.' },
  { match: /^\/operations\/pending-installations/, title: 'Pending installations', description: 'Sold vehicles waiting for assignment, scheduling or installation, oldest first.' },
  { match: /^\/operations\/customers\/[^/]+/, title: 'Customer profile', description: 'Contact details, app login, vehicles and history for one customer.' },
  { match: /^\/operations\/customers/, title: 'Customers', description: 'Search for a customer by name, phone number or registration.' },
  { match: /^\/operations\/whatsapp/, title: 'WhatsApp templates', description: 'Pick a customer and a template, check the message, then send it through the WhatsApp gateway.' },
  { match: /^\/operations\/vehicles\/[^/]+/, title: 'Vehicle profile', description: 'Customer, device, engine kill and every installation record for one vehicle.' },
  { match: /^\/operations\/vehicles/, title: 'Vehicles', description: 'Installed vehicles with live status, engine kill and their installation records.' },
  { match: /^\/operations\/calls/, title: 'Call logs', description: 'Robocall results received from the call provider.' },
  { match: /^\/operations\/complaints/, title: 'Complaints', description: 'Service tickets logged by the team and their resolution progress.' },
  { match: /^\/operations\/inventory/, title: 'Inventory', description: 'Device stock by IMEI and SIM stock held at each station.' },
  { match: /^\/operations\/redos/, title: 'Redos', description: 'Technicians sent back to a vehicle, free when it is our fault and charged when it is the customer’s.' },
  { match: /^\/operations\/refunds/, title: 'Refunds', description: 'Refund requests: what the company keeps, what goes back, and the admin’s approval.' },
  { match: /^\/operations\/transfers/, title: 'Removal transfer', description: 'Moving a device from one vehicle to another in a single job.' },
  { match: /^\/operations\/removals/, title: 'Removals', description: 'Devices to be taken off vehicles, and who is doing it.' },
  { match: /^\/operations\/technicians/, title: 'Technicians', description: 'Field technicians registered by operations, with their home station.' },
  { match: /^\/operations\/reviews/, title: 'Testing review', description: 'Installations submitted by technicians, with their tests and the portal readings behind them.' },
  { match: /^\/operations\/microphones/, title: 'Microphones', description: 'One-way microphone numbers, and the vehicles still waiting for one.' },
  { match: /^\/operations\/reports/, title: 'Operations reports', description: 'Workload, completion and stock totals currently recorded.' },
  { match: /^\/operations\/settings/, title: 'Settings', description: 'Your workspace access and how operational data is protected.' },
];

const managerPages = [
  { match: /^\/manager\/?$/, title: 'Manager overview', description: 'Money collected, invoices to raise and accounts waiting on a security briefing.' },
  { match: /^\/manager\/customers\/[^/]+$/, title: 'Customer account', description: 'Profile, installations, security briefing and the full money history for this customer.' },
  { match: /^\/manager\/sales/, title: 'Monthly sales', description: 'How many sales each salesperson made every month, with their value and the totals.' },
  { match: /^\/manager\/briefing-pending/, title: 'Briefing pending', description: 'Installed customers whose security briefing is not complete, so their account is still inactive.' },
  { match: /^\/manager\/certificates/, title: 'Certificates', description: 'Issue, reissue and cancel vehicle tracker certificates, with the full history.' },
  { match: /^\/manager\/vehicles\/[^/]+/, title: 'Vehicle profile', description: 'Customer, device, engine kill and every installation record for one vehicle.' },
  { match: /^\/manager\/vehicles/, title: 'Vehicles', description: 'Every installed vehicle with its live Active or Inactive status from the tracking server.' },
  { match: /^\/manager\/customers/, title: 'Customer lookup', description: 'Find any customer by name, phone, company or category and review their account.' },
  { match: /^\/manager\/invoices/, title: 'Invoices', description: 'Draft, issue and settle installation invoices, including part payments.' },
  { match: /^\/manager\/pending-payments/, title: 'Pending payments', description: 'New customers who still owe installation or other charges, oldest first.' },
  { match: /^\/manager\/payments/, title: 'Payments', description: 'Every rupee received, with its method, reference and the invoice it settles.' },
  { match: /^\/manager\/complaints/, title: 'Complaints', description: 'Service tickets across the business and how they are progressing.' },
  { match: /^\/manager\/reports/, title: 'Reports', description: 'Invoiced versus collected money, and the operational picture behind it.' },
  { match: /^\/manager\/settings/, title: 'Settings', description: 'Your workspace access and how billing records are protected.' },
];

const salespersonPages = [
  { match: /^\/salesperson\/?$/, title: 'My day', description: 'Your portfolio, follow-ups and requests, scoped to your own account.' },
  { match: /^\/salesperson\/customers\/[^/]+$/, title: 'Customer record', description: 'The full profile, follow-up plan and work history for this customer.' },
  { match: /^\/salesperson\/customers/, title: 'My customers', description: 'Every customer you own, with follow-up dates and priority.' },
  { match: /^\/salesperson\/follow-ups/, title: 'Follow-ups', description: 'Customers due for a call or visit, ordered by date.' },
  { match: /^\/salesperson\/requests/, title: 'Installation requests', description: 'Requests you pushed to operations and where they currently stand.' },
  { match: /^\/salesperson\/complaints/, title: 'Complaints', description: 'Tickets you logged and the resolution progress from operations.' },
  { match: /^\/salesperson\/quotations/, title: 'Quotations', description: 'Offers you have written, the price each one holds and whether the customer answered.' },
  { match: /^\/salesperson\/sales/, title: 'Sales & renewals', description: 'Your sales, price approvals and the renewals you should call about.' },
  { match: /^\/salesperson\/hot-leads/, title: 'Hot leads', description: 'Customers who have agreed to buy but are not installed yet.' },
  { match: /^\/salesperson\/settings/, title: 'Settings', description: 'Your account, workspace access and notification behaviour.' },
];

/* The technician portal writes its own headings (greeting, reference, balance),
   so the shared page header is suppressed to avoid a duplicated title. */
const technicianPages = [
  { match: /^\/technician\/?$/, title: 'Today', description: 'Your installations for today, your stock and anything waiting on operations.', hideHeader: true },
  { match: /^\/technician\/installations\/[^/]+$/, title: 'Installation', description: 'Confirm the device and SIM, run the four tests and submit for approval.', hideHeader: true },
  { match: /^\/technician\/installations$/, title: 'Installations', description: 'Every installation assigned to you, with its testing status.', hideHeader: true },
  { match: /^\/technician\/stock$/, title: 'My stock', description: 'The devices and SIMs issued to you, and where each one stands.', hideHeader: true },
  { match: /^\/technician\/earnings$/, title: 'Earnings', description: 'Approved installations, your rate and payments received.', hideHeader: true },
  { match: /^\/technician\/settings$/, title: 'Settings', description: 'Your account and how your records are protected.', hideHeader: true },
];

export const adminWorkspace = {
  id: 'admin',
  label: 'Admin',
  eyebrow: 'TRACKMASTER HUB · ADMIN',
  homePath: '/admin',
  settingsPath: '/admin/settings',
  navHeading: 'ADMIN WORKSPACE',
  navGroups: adminGroups,
  navItems: adminNavigationItems,
  pages: adminPages,
};

export const salespersonWorkspace = {
  id: 'salesperson',
  label: 'Salesperson',
  eyebrow: 'TRACKMASTER HUB · SALESPERSON',
  homePath: '/salesperson',
  settingsPath: '/salesperson/settings',
  navHeading: 'SALES DESK',
  navGroups: salespersonGroups,
  navItems: salespersonNavigationItems,
  tabs: salespersonTabs,
  menuLinks: [{ to: '/salesperson/follow-ups', label: 'Follow-ups' }, { to: '/salesperson/hot-leads', label: 'Hot leads' }],
  pages: salespersonPages,
};

export const managerWorkspace = {
  id: 'manager',
  label: 'Manager',
  eyebrow: 'TRACKMASTER HUB · MANAGER',
  homePath: '/manager',
  settingsPath: '/manager/settings',
  navHeading: 'MANAGER DESK',
  navGroups: managerGroups,
  navItems: managerNavigationItems,
  pages: managerPages,
};

export const technicianWorkspace = {
  id: 'technician',
  label: 'Technician',
  eyebrow: 'TRACKMASTER HUB · TECHNICIAN',
  homePath: '/technician',
  settingsPath: '/technician/settings',
  navHeading: 'FIELD DESK',
  navGroups: technicianGroups,
  navItems: technicianNavigationItems,
  tabs: technicianTabs,
  pages: technicianPages,
};

export const operationsWorkspace = {
  id: 'operations',
  label: 'Operations',
  eyebrow: 'TRACKMASTER HUB · OPERATIONS',
  homePath: '/operations',
  settingsPath: '/operations/settings',
  navHeading: 'OPERATIONS DESK',
  navGroups: operationsGroups,
  navItems: operationsNavigationItems,
  pages: operationsPages,
};
