import React from 'react';
import { useAuth } from '../context/AuthContext.js';
import {
  LayoutDashboard,
  ShoppingCart,
  Pill,
  Boxes,
  Truck,
  Building2,
  ScanBarcode,
  ScanLine,
  BookOpen,
  Bot,
  FlaskConical,
  FileText,
  Users,
  AlertTriangle,
  ReceiptText,
  Wallet,
  BarChart3,
  ShieldCheck,
  Settings,
  History,
  RotateCcw,
  ClipboardList,
  CloudUpload,
  Droplet,
  ExternalLink
} from 'lucide-react';

export type NavView =
  | 'dashboard'
  | 'pos'
  | 'cash-memo'
  | 'bill-history'
  | 'medicines'
  | 'inventory'
  | 'purchases'
  | 'invoice-scans'
  | 'suppliers'
  | 'barcode'
  | 'dictionary'
  | 'pharma-ai'
  | 'medprac'
  | 'prescriptions'
  | 'patients'
  | 'returns'
  | 'schedule-bd'
  | 'expiry'
  | 'udhaar'
  | 'accounts'
  | 'balance'
  | 'activity'
  | 'reports'
  | 'staff'
  | 'local-fallback-reconcile'
  | 'settings';

interface SidebarProps {
  currentView: NavView;
  onNavigate: (view: NavView) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ currentView, onNavigate }) => {
  const { hasPermission, user } = useAuth();

  const navItems: { id: NavView; label: string; icon: React.ReactNode; permission?: string; adminOnly?: boolean; badge?: string }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={18} /> },
    { id: 'pos', label: 'POS / Counter', icon: <ShoppingCart size={18} />, permission: 'create_sales' },
    { id: 'cash-memo', label: 'Cash Memo 🧾', icon: <ReceiptText size={18} />, permission: 'create_sales' },
    { id: 'bill-history', label: 'Bill History 📜', icon: <ScanBarcode size={18} />, badge: 'SCAN' },
    { id: 'medicines', label: 'Medicines Master', icon: <Pill size={18} /> , permission: 'manage_medicines' },
    { id: 'inventory', label: 'Inventory & Stock', icon: <Boxes size={18} />, permission: 'manage_inventory' },
    { id: 'purchases', label: 'Purchases', icon: <Truck size={18} />, permission: 'view_purchases' },
    { id: 'invoice-scans', label: 'Scanned Invoices', icon: <ScanLine size={18} />, permission: 'view_purchases', badge: 'SCAN' },
    { id: 'suppliers', label: 'Suppliers', icon: <Building2 size={18} />, permission: 'manage_suppliers' },
    { id: 'barcode', label: 'Barcode Center', icon: <ScanBarcode size={18} /> },
    { id: 'dictionary', label: 'Pharma Dictionary 📚', icon: <BookOpen size={18} /> },
    { id: 'pharma-ai', label: 'Pharma.AI 🤖', icon: <Bot size={18} />, permission: 'use_drug_ai' },
    { id: 'medprac', label: 'MedPrac 🧪', icon: <FlaskConical size={18} />, badge: 'SANDBOX' },
    { id: 'prescriptions', label: 'Rx Prescriptions', icon: <FileText size={18} /> },
    { id: 'patients', label: 'Patients & CRM', icon: <Users size={18} />, permission: 'manage_patients' },
    { id: 'returns', label: 'Returns & Refunds', icon: <RotateCcw size={18} />, permission: 'return_sales' },
    { id: 'schedule-bd', label: 'Schedule B & D Register', icon: <ClipboardList size={18} />, permission: 'view_scheduled_register', badge: 'RX' },
    { id: 'udhaar', label: 'Udhaar (Credit) 👥', icon: <Users size={18} /> },
    { id: 'expiry', label: 'Expiry Control', icon: <AlertTriangle size={18} /> },
    { id: 'accounts', label: 'Accounts & Cash', icon: <ReceiptText size={18} />, permission: 'view_accounts' },
    { id: 'balance', label: 'Balance & Day-End 💰', icon: <Wallet size={18} />, permission: 'view_accounts' },
    { id: 'activity', label: 'Activity Log', icon: <History size={18} />, permission: 'view_accounts' },
    { id: 'reports', label: 'Reports', icon: <BarChart3 size={18} />, permission: 'export_data' },
    { id: 'staff', label: 'Staff & Audit', icon: <ShieldCheck size={18} />, adminOnly: true },
    { id: 'local-fallback-reconcile', label: 'Outage Reconciliation', icon: <CloudUpload size={18} />, permission: 'create_purchases' },
    { id: 'settings', label: 'Settings', icon: <Settings size={18} />, adminOnly: true }
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div style={{ width: '42px', height: '42px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0, border: '1px solid rgba(255, 255, 255, 0.15)', backgroundColor: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <img
            src="/logo.jpeg"
            alt="Naveed Medical Pharmacy Logo"
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </div>
        <div className="brand-info">
          <h1>Naveed Pharmacy</h1>
          <span>Management System</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        {navItems.map(item => {
          // Check admin only
          if (item.adminOnly && user?.roleName !== 'Admin') {
            return null;
          }
          // Check permission if specified
          if (item.permission && !hasPermission(item.permission)) {
            return null;
          }

          const isActive = currentView === item.id;

          return (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              className={`nav-item ${isActive ? 'active' : ''}`}
            >
              {item.icon}
              <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
              {item.badge && (
                <span
                  style={{
                    fontSize: '0.6rem',
                    padding: '0.1rem 0.35rem',
                    borderRadius: '4px',
                    backgroundColor: 'rgba(56, 189, 248, 0.15)',
                    color: '#38bdf8',
                    fontWeight: 700
                  }}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
        {hasPermission('welfare_access') && (
          // Naveed Medical Welfare Association blood donation dashboard (separate app at /welfare/).
          <a
            href="/welfare/?from=pharmacy"
            target="_blank"
            rel="noopener"
            className="nav-item"
            style={{ textDecoration: 'none' }}
            title="Opens the blood donation welfare dashboard in a new tab"
          >
            <Droplet size={18} />
            <span style={{ flex: 1, textAlign: 'left' }}>Blood Donation</span>
            <ExternalLink size={14} style={{ opacity: 0.7 }} />
          </a>
        )}
      </nav>

      <div style={{ padding: '0.75rem 1rem', borderTop: '1px solid rgba(255, 255, 255, 0.08)', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
        <div>NMP Enterprise v1.0.0</div>
        <div style={{ color: '#38bdf8' }}>Offline-First & SQLite WAL</div>
      </div>
    </aside>
  );
};

