import { lazy, Suspense, useState } from "react";
import { AppShell } from "./layouts/AppShell.jsx";
import {
  EmptyState,
  Loading,
} from "./components/components.jsx";
import {
  AuthProvider,
  CartProvider,
  NavigationProvider,
  AppLink,
  useAuth,
  useNavigation,
} from "./context/app-context.jsx";
import CheckoutPage from "./pages/checkout-page.jsx";
import {
  AdminInventoryPage,
  AdminPizzasPage,
} from "./pages/admin-pages.jsx";
import {
  AdminOrderDetailPage,
  AdminOrdersPage,
  AdminOverviewPage,
  CustomerDashboardPage,
  CustomerOrderDetailPage,
  CustomerOrdersPage,
  PaymentCancelPage,
  PaymentReturnPage,
} from "./pages/order-pages.jsx";
import {
  AuthPage,
  BuilderPage,
  CartPage,
  ForgotPasswordPage,
  HomePage,
  MenuPage,
  PizzaDetailsPage,
  VerifyEmailPage,
} from "./pages/public-pages.jsx";
import "./styles/production.css";

const PreviewApp = lazy(() => import("./pages/preview/PreviewApp.jsx"));

function RequireRole({ role, children }) {
  const { user, ready } = useAuth();
  const { path } = useNavigation();

  if (!ready)
    return <Loading label="Checking your session…" />;

  if (!user) {
    return (
      <section className="access-panel">
        <span className="eyebrow">SIGN IN REQUIRED</span>
        <h1>This page is for account holders.</h1>
        <p>
          Sign in to continue. Your account role is checked
          by the application and the backend.
        </p>
        <AppLink
          className="primary-action"
          to={`/login?next=${encodeURIComponent(path)}`}
        >
          Sign in ↗
        </AppLink>
      </section>
    );
  }

  const hasRequiredRole = role === "admin"
    ? ["admin", "demoAdmin"].includes(user.role)
    : user.role === role;

  if (role && !hasRequiredRole) {
    return (
      <section className="access-panel">
        <span className="eyebrow">ACCESS RESTRICTED</span>
        <h1>You don’t have access to this area.</h1>
        <p>
          This page is reserved for{" "}
          {role === "admin"
            ? "restaurant administrators"
            : "customers"}
          .
        </p>
        <AppLink
          className="primary-action"
          to={user.role === "admin" || user.role === "demoAdmin" ? "/admin" : "/account"}
        >
          Go to your dashboard ↗
        </AppLink>
      </section>
    );
  }

  return children;
}

function ProductionRouter() {
  const { path, navigate } = useNavigation();
  const { logout } = useAuth();
  const [toast, setToast] = useState("");

  const route =
    path.split("?")[0].replace(/\/$/, "") || "/";

  const flash = (message) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  };

  const onLogout = async () => {
    try {
      await logout();
      flash("You are signed out.");
    } catch {
      flash(
        "You are signed out on this device; the server could not confirm session revocation.",
      );
    } finally {
      navigate("/");
    }
  };

  let page;

  if (route === "/") page = <HomePage />;
  else if (route === "/menu") page = <MenuPage />;
  else if (route === "/builder") page = <BuilderPage />;
  else if (route === "/cart") page = <CartPage />;
  else if (route === "/checkout")
    page = (
      <RequireRole role="customer">
        <CheckoutPage />
      </RequireRole>
    );
  else if (route === "/login")
    page = <AuthPage mode="login" />;
  else if (route === "/admin/login")
    page = <AuthPage mode="login" isAdmin />;
  else if (route === "/register")
    page = <AuthPage mode="register" />;
  else if (route === "/verify-email")
    page = <VerifyEmailPage />;
  else if (route === "/forgot-password")
    page = <ForgotPasswordPage />;
  else if (route === "/reset-password")
    page = <ForgotPasswordPage reset />;
  else if (route === "/account")
    page = (
      <RequireRole role="customer">
        <CustomerDashboardPage />
      </RequireRole>
    );
  else if (route === "/orders")
    page = (
      <RequireRole role="customer">
        <CustomerOrdersPage />
      </RequireRole>
    );
  else if (route === "/payment/return")
    page = (
      <RequireRole role="customer">
        <PaymentReturnPage />
      </RequireRole>
    );
  else if (route === "/payment/cancel")
    page = <PaymentCancelPage />;
  else if (route.startsWith("/orders/"))
    page = (
      <RequireRole role="customer">
        <CustomerOrderDetailPage
          orderId={decodeURIComponent(
            route.slice("/orders/".length),
          )}
        />
      </RequireRole>
    );
  else if (route === "/admin")
    page = (
      <RequireRole role="admin">
        <AdminOverviewPage />
      </RequireRole>
    );
  else if (route === "/admin-demo") page = <AdminOverviewPage />;
  else if (route === "/admin-demo/orders") page = <AdminOrdersPage />;
  else if (route.startsWith("/admin-demo/orders/"))
    page = <AdminOrderDetailPage orderId={decodeURIComponent(route.slice("/admin-demo/orders/".length))} />;
  else if (route === "/admin-demo/pizzas") page = <AdminPizzasPage />;
  else if (route === "/admin-demo/inventory") page = <AdminInventoryPage />;
  else if (route === "/admin/orders")
    page = (
      <RequireRole role="admin">
        <AdminOrdersPage />
      </RequireRole>
    );
  else if (route.startsWith("/admin/orders/"))
    page = (
      <RequireRole role="admin">
        <AdminOrderDetailPage
          orderId={decodeURIComponent(
            route.slice("/admin/orders/".length),
          )}
        />
      </RequireRole>
    );
  else if (route === "/admin/pizzas")
    page = (
      <RequireRole role="admin">
        <AdminPizzasPage />
      </RequireRole>
    );
  else if (route === "/admin/inventory")
    page = (
      <RequireRole role="admin">
        <AdminInventoryPage />
      </RequireRole>
    );
  else if (route.startsWith("/pizzas/"))
    page = (
      <PizzaDetailsPage
        id={decodeURIComponent(
          route.slice("/pizzas/".length),
        )}
      />
    );
  else {
    page = (
      <EmptyState
        title="We can’t find that page."
        copy="It may have moved, or the address may be incorrect."
        action={
          <AppLink className="primary-action" to="/">
            Back to Pomodoro home ↗
          </AppLink>
        }
      />
    );
  }

  return (
    <AppShell toast={toast} onLogout={onLogout}>
      {page}
    </AppShell>
  );
}

export default function App() {
  const pathname = window.location.pathname;

  if (pathname.startsWith("/preview/")) {
    return (
      <Suspense
        fallback={
          <div className="route-loading">
            Opening preview…
          </div>
        }
      >
        <PreviewApp />
      </Suspense>
    );
  }

  return (
    <NavigationProvider>
      <AuthProvider>
        <CartProvider>
          <ProductionRouter />
        </CartProvider>
      </AuthProvider>
    </NavigationProvider>
  );
}
