import * as React from "react";
import { Link, Navigate, Route, Routes } from "react-router-dom";

import { BarChart3, Boxes, Building2, ClipboardList, CreditCard, FileText, LayoutDashboard, Package, Receipt, Settings as Cog, ShieldCheck, ShoppingBag, ShoppingCart, Store, Tags, Truck, Users, Warehouse, Wallet, BadgeDollarSign, Archive, Undo2, Banknote } from "lucide-react";
import { AppShell, RequireRole } from "@/layouts/AppShell";
import Landing from "@/pages/Landing";
import { Button, Spinner } from "@/components/ui";
import type { NavSection } from "@/layouts/AppShell";

const loadAuth = () => import("@/pages/Auth");
const loadShared = () => import("@/pages/Shared");
const loadDiscover = () => import("@/pages/Discover");
const loadVerification = () => import("@/pages/Verification");
const loadMerchantOrders = () => import("@/pages/merchant/Orders");
const loadMerchantCatalog = () => import("@/pages/merchant/Catalog");
const loadMerchantPurchasing = () => import("@/pages/merchant/Purchasing");
const loadMerchantPayments = () => import("@/pages/merchant/Payments");
const loadSupplier = () => import("@/pages/supplier/Supplier");
const loadAdmin = () => import("@/pages/admin/Admin");
const loadStore = () => import("@/pages/store/Store");
const loadAccount = () => import("@/pages/store/Account");
const Subscription = React.lazy(() => import("@/pages/merchant/Subscription"));
const Dashboard = React.lazy(() => import("@/pages/merchant/Dashboard"));
const Wms = React.lazy(() => import("@/pages/merchant/Wms"));
const Crm = React.lazy(() => import("@/pages/merchant/Crm"));
const Accounting = React.lazy(() => import("@/pages/merchant/Accounting"));
const Reports = React.lazy(() => import("@/pages/merchant/Reports"));
const Settings = React.lazy(() => import("@/pages/merchant/Settings"));
const Verifications = React.lazy(() => import("@/pages/admin/Verifications"));

// Stable component references for lazily loaded named exports.
const Login = React.lazy(() => loadAuth().then((m) => ({ default: m.Login })));
const Register = React.lazy(() => loadAuth().then((m) => ({ default: m.Register })));
const Security = React.lazy(() => loadAuth().then((m) => ({ default: m.Security })));
const AuditPage = React.lazy(() => loadShared().then((m) => ({ default: m.AuditPage })));
const Notifications = React.lazy(() => loadShared().then((m) => ({ default: m.Notifications })));
const Discover = React.lazy(() => loadDiscover().then((m) => ({ default: m.Discover })));
const DiscoverProduct = React.lazy(() => loadDiscover().then((m) => ({ default: m.DiscoverProduct })));
const MerchantVerification = React.lazy(() => loadVerification().then((m) => ({ default: m.default })));
const SupplierVerification = React.lazy(() => loadVerification().then((m) => ({ default: m.SupplierVerification })));
const NewOrder = React.lazy(() => loadMerchantOrders().then((m) => ({ default: m.NewOrder })));
const OrderDetail = React.lazy(() => loadMerchantOrders().then((m) => ({ default: m.OrderDetail })));
const OrdersList = React.lazy(() => loadMerchantOrders().then((m) => ({ default: m.OrdersList })));
const Categories = React.lazy(() => loadMerchantCatalog().then((m) => ({ default: m.Categories })));
const Inventory = React.lazy(() => loadMerchantCatalog().then((m) => ({ default: m.Inventory })));
const ProductDetail = React.lazy(() => loadMerchantCatalog().then((m) => ({ default: m.ProductDetail })));
const Products = React.lazy(() => loadMerchantCatalog().then((m) => ({ default: m.Products })));
const Suppliers = React.lazy(() => loadMerchantCatalog().then((m) => ({ default: m.Suppliers })));
const PaymentsPage = React.lazy(() => loadMerchantPayments().then((m) => ({ default: m.PaymentsPage })));
const RefundsPage = React.lazy(() => loadMerchantPayments().then((m) => ({ default: m.RefundsPage })));
const ReturnsPage = React.lazy(() => loadMerchantPayments().then((m) => ({ default: m.ReturnsPage })));
const PurchaseOrderDetail = React.lazy(() => loadMerchantPurchasing().then((m) => ({ default: m.PurchaseOrderDetail })));
const PurchaseOrders = React.lazy(() => loadMerchantPurchasing().then((m) => ({ default: m.PurchaseOrders })));
const Shipments = React.lazy(() => loadMerchantPurchasing().then((m) => ({ default: m.Shipments })));
const SupplierCatalogue = React.lazy(() => loadSupplier().then((m) => ({ default: m.SupplierCatalogue })));
const SupplierDashboard = React.lazy(() => loadSupplier().then((m) => ({ default: m.SupplierDashboard })));
const SupplierInventory = React.lazy(() => loadSupplier().then((m) => ({ default: m.SupplierInventory })));
const SupplierOrderDetail = React.lazy(() => loadSupplier().then((m) => ({ default: m.SupplierOrderDetail })));
const SupplierOrders = React.lazy(() => loadSupplier().then((m) => ({ default: m.SupplierOrders })));
const SupplierPayouts = React.lazy(() => loadSupplier().then((m) => ({ default: m.SupplierPayouts })));
const SupplierProfile = React.lazy(() => loadSupplier().then((m) => ({ default: m.SupplierProfile })));
const SupplierShipments = React.lazy(() => loadSupplier().then((m) => ({ default: m.SupplierShipments })));
const AdminDashboard = React.lazy(() => loadAdmin().then((m) => ({ default: m.AdminDashboard })));
const AdminSettings = React.lazy(() => loadAdmin().then((m) => ({ default: m.AdminSettings })));
const AdminSuppliers = React.lazy(() => loadAdmin().then((m) => ({ default: m.AdminSuppliers })));
const Marketplace = React.lazy(() => loadAdmin().then((m) => ({ default: m.Marketplace })));
const Merchants = React.lazy(() => loadAdmin().then((m) => ({ default: m.Merchants })));
const PlatformReport = React.lazy(() => loadAdmin().then((m) => ({ default: m.PlatformReport })));
const Subscriptions = React.lazy(() => loadAdmin().then((m) => ({ default: m.Subscriptions })));
const Transactions = React.lazy(() => loadAdmin().then((m) => ({ default: m.Transactions })));
const CartPage = React.lazy(() => loadStore().then((m) => ({ default: m.CartPage })));
const CheckoutPage = React.lazy(() => loadStore().then((m) => ({ default: m.CheckoutPage })));
const PayPage = React.lazy(() => loadStore().then((m) => ({ default: m.PayPage })));
const ProductPage = React.lazy(() => loadStore().then((m) => ({ default: m.ProductPage })));
const StoreHome = React.lazy(() => loadStore().then((m) => ({ default: m.StoreHome })));
const StoreLayout = React.lazy(() => loadStore().then((m) => ({ default: m.StoreLayout })));
const AccountLayout = React.lazy(() => loadAccount().then((m) => ({ default: m.AccountLayout })));
const Addresses = React.lazy(() => loadAccount().then((m) => ({ default: m.Addresses })));
const MyOrder = React.lazy(() => loadAccount().then((m) => ({ default: m.MyOrder })));
const MyOrders = React.lazy(() => loadAccount().then((m) => ({ default: m.MyOrders })));
const Profile = React.lazy(() => loadAccount().then((m) => ({ default: m.Profile })));
const Support = React.lazy(() => loadAccount().then((m) => ({ default: m.Support })));

const merchantNav: NavSection[] = [
  { items: [{ to: "/app", label: "Dashboard", icon: LayoutDashboard, end: true }] },
  { title: "Sales", items: [{ to: "/app/orders", label: "Orders", icon: ShoppingBag, perm: "orders.view" }, { to: "/app/payments", label: "Payments", icon: CreditCard, perm: "payments.view" }, { to: "/app/refunds", label: "Refunds", icon: Undo2, perm: "refunds.view" }, { to: "/app/returns", label: "Returns", icon: Undo2, perm: "refunds.view" }] },
  { title: "Catalogue", items: [{ to: "/app/products", label: "Products", icon: Package, perm: "products.view" }, { to: "/app/categories", label: "Categories", icon: Tags, perm: "products.view" }, { to: "/app/inventory", label: "Product & stock", icon: Boxes, perm: "inventory.view" }, { to: "/app/suppliers", label: "Suppliers", icon: Building2, perm: "suppliers.view" }] },
  { title: "Fulfilment", items: [{ to: "/app/purchasing", label: "Purchasing", icon: ClipboardList, perm: "purchasing.view" }, { to: "/app/shipments", label: "Shipments", icon: Truck, perm: "shipments.view" }, { to: "/app/warehouse", label: "Warehouse", icon: Warehouse, perm: "warehouse.view" }] },
  { title: "Business", items: [{ to: "/app/crm", label: "Customers & CRM", icon: Users, perm: "customers.view" }, { to: "/app/accounting", label: "Accounting", icon: Wallet, perm: "accounting.view" }, { to: "/app/reports", label: "Reports", icon: BarChart3, perm: "reports.view" }, { to: "/app/verification", label: "Verification", icon: ShieldCheck }, { to: "/app/subscription", label: "Subscription", icon: BadgeDollarSign }, { to: "/app/settings", label: "Settings", icon: Cog, perm: "settings.view" }, { to: "/app/audit", label: "Audit trail", icon: FileText, perm: "audit.view" }] },
];
const supplierNav: NavSection[] = [{ items: [
  { to: "/supplier", label: "Dashboard", icon: LayoutDashboard, end: true }, { to: "/supplier/purchase-orders", label: "Purchase orders", icon: ClipboardList }, { to: "/supplier/shipments", label: "Shipments", icon: Truck },
  { to: "/supplier/catalogue", label: "Product catalogue", icon: Package }, { to: "/supplier/inventory", label: "Inventory", icon: Archive }, { to: "/supplier/payouts", label: "Payouts", icon: Banknote }, { to: "/supplier/verification", label: "Verification", icon: ShieldCheck }, { to: "/supplier/profile", label: "Profile", icon: Building2 },
] }];
const adminNav: NavSection[] = [{ items: [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true }, { to: "/admin/merchants", label: "Merchants", icon: Store }, { to: "/admin/suppliers", label: "Suppliers", icon: Building2 }, { to: "/admin/subscriptions", label: "Subscriptions", icon: BadgeDollarSign },
  { to: "/admin/verifications", label: "Verifications", icon: ShieldCheck }, { to: "/admin/marketplace", label: "Marketplace", icon: ShoppingCart }, { to: "/admin/transactions", label: "Transactions", icon: CreditCard }, { to: "/admin/reports", label: "Reports", icon: BarChart3 }, { to: "/admin/audit", label: "Audit trail", icon: FileText }, { to: "/admin/settings", label: "Platform settings", icon: Cog },
] }];

export default function App() {
  return (
    <React.Suspense fallback={<div className="flex min-h-screen items-center justify-center"><Spinner label="Loading" /></div>}>
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/security" element={<Security />} />
      <Route path="/discover" element={<Discover />} />
      <Route path="/discover/:slug/:pslug" element={<DiscoverProduct />} />
      <Route path="/s/:slug" element={<StoreLayout />}>
        <Route index element={<StoreHome />} /><Route path="p/:pslug" element={<ProductPage />} /><Route path="cart" element={<CartPage />} /><Route path="checkout" element={<CheckoutPage />} /><Route path="pay/:orderId" element={<PayPage />} />
      </Route>
      <Route path="/account" element={<RequireRole roles={["customer"]}><AccountLayout /></RequireRole>}>
        <Route index element={<Navigate to="orders" replace />} /><Route path="orders" element={<MyOrders />} /><Route path="orders/:id" element={<MyOrder />} /><Route path="addresses" element={<Addresses />} /><Route path="support" element={<Support />} /><Route path="profile" element={<Profile />} /><Route path="notifications" element={<Notifications />} />
      </Route>
      <Route path="/app" element={<RequireRole roles={["merchant_owner", "staff"]}><AppShell brand="TindaHUB" nav={merchantNav} notifPath="/app/notifications" /></RequireRole>}>
        <Route index element={<Dashboard />} /><Route path="orders" element={<OrdersList />} /><Route path="orders/new" element={<NewOrder />} /><Route path="orders/:id" element={<OrderDetail />} />
        <Route path="payments" element={<PaymentsPage />} /><Route path="refunds" element={<RefundsPage />} /><Route path="returns" element={<ReturnsPage />} />
        <Route path="products" element={<Products />} /><Route path="products/:id" element={<ProductDetail />} /><Route path="categories" element={<Categories />} /><Route path="inventory" element={<Inventory />} /><Route path="suppliers" element={<Suppliers />} />
        <Route path="purchasing" element={<PurchaseOrders />} /><Route path="purchasing/:id" element={<PurchaseOrderDetail />} /><Route path="shipments" element={<Shipments />} /><Route path="warehouse" element={<Wms />} />
        <Route path="crm" element={<Crm />} /><Route path="accounting" element={<Accounting />} /><Route path="reports" element={<Reports />} /><Route path="verification" element={<MerchantVerification />} /><Route path="subscription" element={<Subscription />} /><Route path="settings" element={<Settings />} />
        <Route path="audit" element={<AuditPage endpoint="/m/audit" />} /><Route path="notifications" element={<Notifications />} />
      </Route>
      <Route path="/supplier" element={<RequireRole roles={["supplier"]}><AppShell brand="TindaHUB Supplier" nav={supplierNav} notifPath="/supplier/notifications" /></RequireRole>}>
        <Route index element={<SupplierDashboard />} /><Route path="purchase-orders" element={<SupplierOrders />} /><Route path="purchase-orders/:id" element={<SupplierOrderDetail />} /><Route path="shipments" element={<SupplierShipments />} /><Route path="catalogue" element={<SupplierCatalogue />} /><Route path="inventory" element={<SupplierInventory />} /><Route path="payouts" element={<SupplierPayouts />} /><Route path="verification" element={<SupplierVerification />} /><Route path="profile" element={<SupplierProfile />} /><Route path="notifications" element={<Notifications />} />
      </Route>
      <Route path="/admin" element={<RequireRole roles={["platform_admin"]}><AppShell brand="TindaHUB Admin" nav={adminNav} notifPath="/admin/notifications" /></RequireRole>}>
        <Route index element={<AdminDashboard />} /><Route path="merchants" element={<Merchants />} /><Route path="suppliers" element={<AdminSuppliers />} /><Route path="verifications" element={<Verifications />} /><Route path="subscriptions" element={<Subscriptions />} /><Route path="marketplace" element={<Marketplace />} /><Route path="transactions" element={<Transactions />} /><Route path="reports" element={<PlatformReport />} /><Route path="audit" element={<AuditPage endpoint="/admin/audit" />} /><Route path="settings" element={<AdminSettings />} /><Route path="notifications" element={<Notifications />} />
      </Route>
      <Route path="*" element={
        <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-accent/50 to-background px-4 text-center">
          <p className="text-5xl font-bold tracking-tight text-primary">404</p>
          <h1 className="mt-3 text-2xl font-semibold">Page not found</h1>
          <p className="mt-2 max-w-sm text-sm text-muted-foreground">The link may have changed, or the store you are looking for is no longer published.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3"><Button asChild><Link to="/">Back to home</Link></Button><Button asChild variant="outline"><Link to="/discover">Discover products</Link></Button></div>
        </div>
      } />
    </Routes>
    </React.Suspense>
  );
}
void React;
