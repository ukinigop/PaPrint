import { Redirect } from "expo-router";
import { useApp } from "../state";
import { AccountLoading, CompleteCustomerProfile } from "../AccountScreen";
export default function Index() {
  const { user, restoring } = useApp();
  if (restoring) return <AccountLoading />;
  if (user?.needsProfile) return <CompleteCustomerProfile />;
  return (
    <Redirect
      href={
        !user
          ? "/login"
          : user.accountType === "admin"
            ? "/admin"
            : user.accountType === "owner"
              ? "/workspace"
              : "/home"
      }
    />
  );
}
