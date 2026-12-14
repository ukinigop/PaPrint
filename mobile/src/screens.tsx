import {
  canEndOrder,
  isActiveOrder,
  isTerminalOrder,
  isCancelledOrRejected,
  cashUnderReview,
  paymentLabel,
} from "./orderStatus";
import { EndOrderPanel, OrderOutcome } from "./OrderOutcome";
import { Admin } from "./Admin";
import { Brand } from "./Brand";
import Feather from "@expo/vector-icons/Feather";
import { BookingProgress, CityMark, StudioPrint } from "./Studio";
import { PdfFilePreview } from "./PdfFilePreview";
import { pricingSummary } from "./pricingSummary";
import { canEstimatePickup, fromManilaInput, pickupTimeLabel } from "./pickupEstimate";
import { PickupSlots } from "./PickupSlots";
import { parseShopHours, withinShopHours } from "./shopSchedule.mjs";
import React, { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect, router, useLocalSearchParams, type Href } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { Text } from "./ui";
import { useStyles } from "./styles";
import { useAppearance } from "./Appearance";
import { AppearanceSettings } from "./AppearanceSettings";
import { CustomerCashPickup } from "./CashPickup";
import { CustomerGcashPayment } from "./GcashPayment";
import {
  Art,
  Card,
  Field,
  LinkText,
  money,
  orderCode,
  Pair,
  Pill,
  Segments,
  stage,
} from "./design";
import {
  MotionButton as Button,
  MotionCardPressable,
  MotionReveal,
  DisclosureChevron,
  SuccessNotice,
  UploadProgress,
} from "./motion";
import { AccountLoading, AccountScreen, CompleteCustomerProfile } from "./AccountScreen";
import { PickupConfirmation } from "./PickupConfirmation";
import { Messages } from "./Messages";
import { hasColorRange, moneyRange, orderTotal } from "./PrintQuote";
import { useApp } from "./state";
import * as api from "./api";
import type { Order } from "./types";
import { Workspace } from "./Workspace";
import { duplicateFileIds, StaleSessionError, uploadBatch, placeBooking } from "./customerFlow";
import { mobileNumberMessage, validPhone } from "./accountValidation";
import { useQuote } from "./useQuote";
import { ShopGallery } from "./ShopGallery";
import { ShopCard } from "./ShopCard";
import { BookmarkButton } from "./BookmarkButton";
import type { CustomerTab as Tab } from "./customerTabs";
import {
  sortShops,
  distanceKm,
  shopMapUrl,
  savedShopLabel,
  shopHours,
  type Coordinates,
} from "./shopDiscovery";

function Frame({
  title,
  subtitle,
  tab,
  back,
  backAction,
  backLabel = "Back",
  footer,
  bookingStep,
  scrollRef,
  fill = false,
  children,
}: {
  title: string;
  subtitle?: string;
  tab?: Tab;
  back?: Href;
  backAction?: () => void;
  backLabel?: string;
  footer?: React.ReactNode;
  bookingStep?: React.ComponentProps<typeof BookingProgress>["current"];
  scrollRef?: React.RefObject<ScrollView | null>;
  fill?: boolean;
  children: React.ReactNode;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const app = useApp();
  const { height } = useWindowDimensions();
  const sticky = !!footer && height >= 520;
  const Content = fill ? View : ScrollView;
  const padding = { paddingHorizontal: 20, paddingTop: 16, gap: 18, paddingBottom: fill ? 10 : sticky ? 18 : 28 };
  const errorNotice = app.error ? (
    <View accessibilityRole="alert" style={[s.error, { alignItems: "center" }]}>
      <Text style={{ flex: 1, color: colors.error }}>{app.error}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss error"
        style={s.iconAction}
        onPress={() => app.setError("")}
      >
        <Feather name="x" size={18} color={colors.error} />
      </Pressable>
    </View>
  ) : null;
  return (
    <SafeAreaView
      style={s.safe}
      edges={tab ? ["top", "left", "right"] : undefined}
    >
      <KeyboardAvoidingView
        style={[s.app, fill && { minHeight: 0 }]}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Content
          style={[{ flex: 1, minHeight: 0 }, fill && padding]}
          {...(!fill && { ref: scrollRef, keyboardShouldPersistTaps: "handled" as const,
          refreshControl:
            <RefreshControl
              refreshing={app.loading}
              onRefresh={() => {
                void app.refresh(true);
              }}
            />,
          contentContainerStyle: padding })}
        >
          <View style={s.masthead}>
            {back ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  backLabel === "Back" ? "Go back" : "Back to " + backLabel
                }
                onPress={backAction ?? (() => router.dismissTo(back))}
                style={[s.row, { minWidth: 44, minHeight: 44 }]}
              >
                <Feather name="arrow-left" size={19} color={colors.primary} />
                <Text style={s.fieldLabel}>{backLabel}</Text>
              </Pressable>
            ) : (
              <Brand width={34} />
            )}
            <View style={s.row}>
              <CityMark />
              {tab && (
                <Pressable accessibilityRole="button" accessibilityLabel="Profile"
                  style={[s.iconAction, { borderWidth: 1, borderColor: colors.line, borderRadius: 22 }]}
                  onPress={() => router.push("/profile")}>
                  <Feather name="user" size={20} color={colors.primary} />
                </Pressable>
              )}
            </View>
          </View>
          {!!title && <View style={{ gap: 6 }}>
            <Text accessibilityRole="header" style={s.heading}>
              {title}
            </Text>
            {subtitle && (
              <Text style={[s.body, { color: colors.muted }]}>{subtitle}</Text>
            )}
          </View>}
          {bookingStep && <BookingProgress current={bookingStep} />}
          {!footer && errorNotice}
          {app.refreshError ? (
            <Card>
              <Text accessibilityRole="alert" style={{ color: colors.error }}>
                {app.refreshError}
              </Text>
              <Text style={s.small}>
                Your last loaded orders are still shown. Refresh to check the
                latest status.
              </Text>
              <Button
                title="Retry refresh"
                secondary
                loading={app.loading}
                onPress={() => void app.refresh(true)}
              />
            </Card>
          ) : null}
          {children}
          {!!footer && !sticky && (
            <View style={{ gap: 8 }}>
              {errorNotice}
              {footer}
            </View>
          )}
        </Content>
        {sticky && (
          <View style={s.actionFooter}>
            {errorNotice}
            {footer}
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
function useAction() {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const { setError } = useApp();
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const current = api.captureSession();
    try {
      await action();
    } catch (e) {
      if (current() && !(e instanceof StaleSessionError))
        setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, run };
}
function OrderCard({
  order,
  from,
}: {
  order: Order;
  from: "home" | "active" | "history";
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const ready = order.status === "Ready for pickup";
  const fileName = order.files[0]?.name || "Documents";
  return (
    <MotionCardPressable
      accessibilityRole="button"
      accessibilityLabel={
        "View order for " +
        fileName +
        ", " +
        orderCode(order._id) +
        ", " +
        order.shop.name +
        ", " +
        stage(order.status)
      }
      onPress={() =>
        router.push({ pathname: "/order", params: { id: order._id, from } })
      }
    >
      <Card>
        <View style={[s.between, { flexWrap: "wrap" }]}>
          <Text style={[s.cardTitle, { flexGrow: 1, flexShrink: 1, flexBasis: 160 }]} numberOfLines={2}>
            {fileName}
            {order.files.length > 1 ? ` +${order.files.length - 1} more` : ""}
          </Text>
          <Pill
            tone={
              order.status === "Ready for pickup"
                ? "solid"
                : order.status === "Rejected"
                  ? "negative"
                  : isTerminalOrder(order)
                    ? "neutral"
                    : order.status === "Queued" || order.status === "Printing"
                      ? "neutral"
                      : "primary"
            }
          >
            {cashUnderReview(order) || order.status === "Awaiting payment" || order.status === "Awaiting quote" ? paymentLabel(order) : stage(order.status)}
          </Pill>
        </View>
        <View style={{ gap: 3 }}>
          <View style={s.between}>
            <Text style={s.fieldLabel}>{order.shop.name}</Text>
            <Feather
              name="chevron-right"
              size={18}
              color={colors.muted}
              accessible={false}
            />
          </View>
          <Text style={s.small} numberOfLines={2}>
            {orderCode(order._id)}
          </Text>
        </View>
        <Text style={s.small}>
          {cashUnderReview(order) || order.status === "Awaiting payment" || order.status === "Awaiting quote" ? orderTotal(order) : isCancelledOrRejected(order)
            ? "No payment due"
            : order.paymentStatus === "paid"
              ? money(order.amount) + " · Paid"
              : "Pay on pickup · " + money(order.amount) + " due"}
        </Text>
        {canEstimatePickup(order) && order.estimatedPickupAt && (
          <Text style={[s.small, { color: colors.primary }]}>
            Estimated pickup: {pickupTimeLabel(order.estimatedPickupAt)}
          </Text>
        )}
        {ready && (
          <Text style={[s.fieldLabel, { color: colors.primary }]}>
            Show pickup code →
          </Text>
        )}
      </Card>
    </MotionCardPressable>
  );
}
function Home() {
  const s = useStyles();
  const { colors } = useAppearance();
  const { user, shops, orders, loading, draft } = useApp();
  const activeOrders = orders.filter(isActiveOrder);
  const active =
    activeOrders.find((order) => order.status === "Ready for pickup") ||
    activeOrders[0];
  const draftShop = shops.find((shop) => shop._id === draft.shop?._id);
  const resume = !!draftShop?.open && draft.files.length > 0;
  const partner =
    shops.find((shop) => shop.open && user?.savedShops?.includes(shop._id)) ||
    shops.find((shop) => shop.open) ||
    shops[0];
  const activeSection = active && (
    <View style={{ gap: 8 }}>
      <View style={[s.between, { flexWrap: "wrap" }]}>
        <Text style={s.sectionTitle}>Your current order</Text>
        {activeOrders.length > 1 && (
          <LinkText onPress={() => router.navigate("/orders")}>
            All {activeOrders.length} active →
          </LinkText>
        )}
      </View>
      <OrderCard order={active} from="home" />
    </View>
  );
  return (
    <Frame
      title="Print"
      subtitle={
        "Hello, " + user?.name.split(" ")[0] + ". What are we printing?"
      }
      tab="Print"
    >
      {active?.status === "Ready for pickup" && activeSection}
      <MotionCardPressable
        accessibilityRole="button"
        accessibilityLabel={
          resume ? "Continue print order" : "Start a print order"
        }
        onPress={() =>
          resume ? router.push("/options") : router.navigate("/shops")
        }
      >
        <View
          style={{
            borderRadius: 20,
            overflow: "hidden",
            backgroundColor: colors.feature,
          }}
        >
          <StudioPrint
            style={{
              width: "100%",
              aspectRatio: active || resume ? 3.2 : 2.05,
            }}
          />
          <View
            style={[s.between, { paddingHorizontal: 18, paddingVertical: 16 }]}
          >
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[s.sectionTitle, { color: colors.featureInk }]}>
                {resume ? "Continue print order" : "Start a print order"}
              </Text>
              <Text style={[s.small, { color: colors.featureMuted }]}>
                {resume
                  ? `${draftShop.name} · ${draft.files.length} ${draft.files.length === 1 ? "file" : "files"}`
                  : "Choose a partner shop"}
              </Text>
            </View>
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: colors.featureMuted,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Feather name="arrow-up-right" size={21} color={colors.feature} />
            </View>
          </View>
        </View>
      </MotionCardPressable>
      {active?.status !== "Ready for pickup" && activeSection}
      {!active && !resume && partner && (
        <View style={{ gap: 8 }}>
          <View style={s.between}>
            <Text style={s.sectionTitle}>
              {user?.savedShops?.includes(partner._id)
                ? "Bookmarked shop"
                : "Partner shop"}
            </Text>
            <LinkText onPress={() => router.navigate("/shops")}>
              All shops →
            </LinkText>
          </View>
          <ShopCard shop={partner} from="home" />
        </View>
      )}
      {!active && !resume && !shops.length && (
        <Text style={s.small}>
          {loading
            ? "Loading partner shops…"
            : "Partner shops will appear here once they are approved."}
        </Text>
      )}
    </Frame>
  );
}
function Shops({ view }: { view?: string }) {
  const s = useStyles();
  const { colors } = useAppearance();
  const { shops, loading, user } = useApp();
  const [query, setQuery] = useState("");
  const filter =
    view === "bookmarks"
      ? "Bookmarks"
      : view === "all"
        ? "All shops"
        : "Open now";
  const [sorting, setSorting] = useState(false);
  const [sort, setSort] = useState("Recommended");
  const [origin, setOrigin] = useState<Coordinates | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState("");
  const locationRequest = useRef(0);
  async function chooseSort(value: string) {
    const request = ++locationRequest.current;
    setSort(value);
    setLocationNotice("");
    setLocating(false);
    if (value !== "Nearby" || origin) return;
    if (!shops.some((shop) => shop.coordinates)) {
      setLocationNotice(
        "Shop map pins aren’t available yet. You can still find each shop using its map button.",
      );
      return;
    }
    setLocating(true);
    try {
      const location = await import("expo-location");
      if (!(await location.requestForegroundPermissionsAsync()).granted)
        throw new Error(
          "Location access is off. Enable it in your browser or device settings, then try Nearby again.",
        );
      const position = await Promise.race([
        location.getCurrentPositionAsync({
          accuracy: location.Accuracy.Balanced,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () =>
              reject(
                new Error("Location took too long. Please try Nearby again."),
              ),
            15000,
          ),
        ),
      ]);
      if (locationRequest.current === request) setOrigin(position.coords);
    } catch (error) {
      if (locationRequest.current === request)
        setLocationNotice(
          error instanceof Error
            ? error.message
            : "Couldn’t find your location. Try again.",
        );
    } finally {
      if (locationRequest.current === request) setLocating(false);
    }
  }
  const result = sortShops(
    shops.filter(
      (s) =>
        (filter !== "Open now" || s.open) &&
        (filter !== "Bookmarks" || !!user?.savedShops?.includes(s._id)) &&
        (s.name + " " + (s.locationAddress || s.address))
          .toLowerCase()
          .includes(query.toLowerCase()),
    ),
    sort,
    origin,
  );
  return (
    <Frame title="Shops" tab="Shops">
      <Field
        label="Find a shop"
        placeholder="Search shops or neighborhood"
        value={query}
        onChangeText={setQuery}
      />
      <Segments
        values={["Open now", "All shops", "Bookmarks"]}
        value={filter}
        onChange={(next) =>
          router.setParams({
            view:
              next === "Bookmarks"
                ? "bookmarks"
                : next === "All shops"
                  ? "all"
                  : "open",
          })
        }
      />
      <View style={{ gap: 5 }}>
        <View style={[s.between, { flexWrap: "wrap" }]}>
          <Text accessibilityLiveRegion="polite" style={s.small}>
            {result.length} {result.length === 1 ? "shop" : "shops"}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={"Sort shops, " + sort}
            accessibilityState={{ expanded: sorting }}
            aria-expanded={sorting}
            onPress={() => setSorting(!sorting)}
            style={[s.row, { minHeight: 44, gap: 6 }]}
          >
            <Feather name="sliders" size={15} color={colors.primary} />
            <Text style={s.fieldLabel}>{sort}</Text>
            <Feather
              name={sorting ? "chevron-up" : "chevron-down"}
              size={15}
              color={colors.primary}
            />
          </Pressable>
        </View>
        {sorting && (
          <Segments
            values={["Recommended", "Most Bookmarked", "Nearby"]}
            value={sort}
            onChange={(value) => {
              setSorting(false);
              void chooseSort(value);
            }}
          />
        )}
      </View>
      {sort === "Nearby" && (
        <Text style={s.small}>
          {locating
            ? "Finding your location…"
            : locationNotice ||
              (origin
                ? "Sorted by straight-line distance. Shops without a map pin appear last."
                : "Use your location to find the closest shops. Your location isn’t saved to your account.")}
        </Text>
      )}
      {result.map((shop) => (
        <ShopCard
          key={shop._id}
          shop={shop}
          from={view}
          distance={
            sort === "Nearby" && origin
              ? distanceKm(origin, shop.coordinates)
              : undefined
          }
        />
      ))}
      {!result.length && (
        <Text style={s.muted}>
          {!shops.length && loading
            ? "Loading partner shops…"
            : !shops.length
              ? "No partner shops are available yet. Please check back soon."
              : filter === "Bookmarks" && !query.trim()
                ? "Your bookmarked shops appear here. Tap the bookmark on a shop to save it."
                : filter === "Open now" && !query.trim()
                  ? "No shops are open right now. Check All shops for contact details and hours."
                  : "No matching shops. Try another name or filter."}
        </Text>
      )}
    </Frame>
  );
}
function ShopDetails({ id, from }: { id: string; from?: string }) {
  const s = useStyles();
  const app = useApp();
  const shop = app.shops.find((s) => s._id === id);
  const [switchRequest, setSwitchRequest] = useState("");
  const back =
    from === "home"
      ? "/home"
      : from === "bookmarks" || from === "open" || from === "all"
        ? { pathname: "/shops" as const, params: { view: from } }
        : "/shops";
  if (!shop)
    return (
      <Frame
        title="Shop details"
        tab="Shops"
        back={back}
        backLabel={from === "home" ? "Print" : "Shops"}
      >
        <Text style={s.muted}>
          {app.loading ? "Loading shop…" : "This shop is unavailable."}
        </Text>
      </Frame>
    );
  const sameShop = app.draft.shop?._id === shop._id;
  const draftShop = app.shops.find((item) => item._id === app.draft.shop?._id);
  const hasFiles = app.draft.files.length > 0;
  const transferKey = shop._id + ":" + app.draft.requestKey;
  const switching = hasFiles && !sameShop && switchRequest === transferKey;
  const ongoing = shop.queue?.ongoing ?? 0;
  function startBooking() {
    if (!shop?.open) return;
    if (hasFiles && !sameShop && !switching) {
      setSwitchRequest(transferKey);
      return;
    }
    app.begin(shop, hasFiles);
    setSwitchRequest("");
    router.push(hasFiles ? "/options" : "/upload");
  }
  return (
    <Frame
      title={shop.name}
      tab="Shops"
      back={back}
      backLabel={from === "home" ? "Print" : "Shops"}
      footer={
        <View style={{ gap: 8 }}>
          {switching && shop.open && (
            <Text accessibilityLiveRegion="polite" style={s.body}>
              Move your draft to {shop.name}? Your files and print settings carry over.
              Choose a new pickup time for this shop.
            </Text>
          )}
          {shop.open ? (
            <View style={{ flexDirection: "row", gap: 8 }}>
              {switching && draftShop?.open && (
                <View style={{ flex: 1 }}>
                  <Button
                    secondary
                    title="Keep current shop"
                    onPress={() => {
                      setSwitchRequest("");
                      router.push("/options");
                    }}
                  />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Button
                  title={
                    switching
                      ? "Move draft here"
                      : sameShop && hasFiles
                        ? "Continue your draft"
                        : "Print with this shop"
                  }
                  onPress={startBooking}
                />
              </View>
              {hasFiles && (sameShop || (switching && !draftShop?.open)) && <View style={{ flex: 1 }}>
                <Button secondary title="Submit new order" onPress={() => {
                  app.startNewOrder(shop);
                  router.push("/upload");
                }} />
              </View>}
            </View>
          ) : (
            <>
              <Text style={s.small}>
                Closed for new bookings. Contact the shop for existing pickups.
              </Text>
              <Button
                secondary
                title="Find an open shop"
                onPress={() =>
                  router.dismissTo({
                    pathname: "/shops",
                    params: { view: "open" },
                  })
                }
              />
            </>
          )}
        </View>
      }
    >
      <View style={{ position: "relative" }}>
        <Card>
          <ShopGallery key={shop._id} shop={shop} />
          <View style={[s.between, { flexWrap: "wrap" }]}>
            <Pill tone={shop.open ? "positive" : "neutral"}>
              {shop.open ? "Open now" : "Closed"}
            </Pill>
            <Text style={s.small}>{savedShopLabel(shop.savedCount)}</Text>
          </View>
          <Pair label="Hours" value={shopHours(shop.hours)} />
          <Pair
            label="Print queue"
            value={
              ongoing + (ongoing === 1 ? " ongoing order" : " ongoing orders")
            }
          />
          {app.workspace?._id !== shop._id && <Button secondary title="Message shop"
            onPress={() => router.push({ pathname: "/conversation", params: { peer: shop._id } })} />}
        </Card>
        <View style={{ position: "absolute", top: 28, right: 28 }}>
          <BookmarkButton shopId={shop._id} name={shop.name} />
        </View>
      </View>
      <Card>
        <Text style={s.cardTitle}>Services</Text>
        <Pair label="Black & white" value={money(shop.monoRate) + " / page"} />
        <Pair label="Full color" value={hasColorRange(shop) || !shop.acceptsGcash ? moneyRange(shop.colorRate, shop.colorRateMax) + " / page" : "Unavailable"} />
        <Pair label="Paper sizes" value="A4 · Letter · Legal" />
        <Text style={s.small}>The shop reviews print requests and sends the final quote before you pay.</Text>
      </Card>
      <Card>
        <Text style={s.cardTitle}>Pickup location</Text>
        <Text style={s.body}>{shop.locationAddress || shop.address}</Text>
        <Pair label="Contact" value={shop.contact || "Not listed"} />
        <Button
          secondary
          title="Where is this shop?"
          onPress={() => {
            void Linking.openURL(shopMapUrl(shop)).catch(() =>
              app.setError("Couldn’t open Maps. Please try again."),
            );
          }}
        />
        <Text style={s.small}>
          {shop.coordinates
            ? "Opens the storefront pin in Google Maps."
            : "Opens an address search in Google Maps. Confirm the location with the shop."}
        </Text>
      </Card>
    </Frame>
  );
}
function fileCount(count: number) {
  return count + (count === 1 ? " file" : " files");
}
function FileRows({ busy = false }: { busy?: boolean }) {
  const s = useStyles();
  const { colors } = useAppearance();
  const { draft, setDraft } = useApp();
  const duplicates = duplicateFileIds(draft.files);
  return (
    <>
      {draft.files.map((f, index) => (
        <View
          key={f._id}
          style={[
            s.row,
            {
              paddingVertical: 4,
              borderTopWidth: index ? 1 : 0,
              borderColor: colors.line,
            },
          ]}
        >
          <Feather name="file-text" size={19} color={colors.primary} />
          <PdfFilePreview id={f._id} name={f.name}>
            <Text
              style={s.body}
              numberOfLines={2}
              ellipsizeMode="middle"
              accessibilityLabel={f.name}
            >
              {f.name}
            </Text>
            <Text style={s.small}>
              {f.pages} {f.pages === 1 ? "page" : "pages"} ·{" "}
              {Math.ceil(f.size / 1024).toLocaleString()} KB
            </Text>
            {duplicates.has(f._id) && (
              <Text style={[s.small, { color: colors.error, fontWeight: "700" }]}>Duplicate</Text>
            )}
          </PdfFilePreview>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={(duplicates.has(f._id) ? "Remove duplicate " : "Remove ") + f.name}
            disabled={busy}
            accessibilityState={{ disabled: busy }}
            onPress={() =>
              setDraft((d) => ({
                ...d,
                files: d.files.filter((x) => x._id !== f._id),
              }))
            }
            style={{
              padding: 10,
              minWidth: 44,
              minHeight: 44,
              alignItems: "center",
              justifyContent: "center",
              opacity: busy ? 0.5 : 1,
            }}
          >
            <Feather name="x" size={18} color={colors.muted} />
          </Pressable>
        </View>
      ))}
    </>
  );
}
function Upload() {
  const s = useStyles();
  const { colors } = useAppearance();
  const app = useApp(),
    { busy, run } = useAction();
  const [progress, setProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [remaining, setRemaining] = useState<
    DocumentPicker.DocumentPickerAsset[]
  >([]);
  const [uploadError, setUploadError] = useState("");
  const [filePercent, setFilePercent] = useState(0);
  if (!app.draft.shop) return <Redirect href="/shops" />;
  const count = app.draft.files.length;
  const hasDuplicates = duplicateFileIds(app.draft.files).size > 0;
  async function upload(assets: DocumentPicker.DocumentPickerAsset[]) {
    const current = api.captureSession();
    const key = app.draft.requestKey;
    setUploadError("");
    const result = await uploadBatch(
      assets,
      (asset) => {
        setFilePercent(0);
        return api.uploadPrintPdf(asset, app.maxDirectUploadBytes, setFilePercent);
      },
      (files) =>
        app.setDraft((d) =>
          d.requestKey === key ? { ...d, files: [...d.files, ...files] } : d,
        ),
      (completed, total) => setProgress({ completed, total }),
      current,
    );
    setRemaining(result.remaining);
    setUploadError(result.error);
    setProgress(null);
    setFilePercent(0);
  }
  async function pick() {
    const current = api.captureSession();
    const result = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
      multiple: true,
      base64: false,
      copyToCacheDirectory: true,
    });
    if (!current()) throw new StaleSessionError();
    if (result.canceled) return;
    if (result.assets.length + app.draft.files.length > 5)
      throw new Error("Choose up to 5 files per order.");
    if (result.assets.some((f) => (f.size || 0) > app.maxUploadBytes))
      throw new Error(
        "Each file must be " +
          app.maxUploadBytes / 1024 / 1024 +
          " MB or smaller.",
      );
    await upload(result.assets);
  }
  return (
    <Frame
      title="Upload files"
      bookingStep="Files"
      back={{ pathname: "/shop", params: { id: app.draft.shop._id } }}
      backLabel="Shop details"
      subtitle={app.draft.shop.name}
      footer={
        count > 0 && (hasDuplicates || !remaining.length) ? (
          <View style={{ gap: 10 }}>
            {hasDuplicates && (
              <View accessibilityRole="alert" accessibilityLiveRegion="polite"
                style={[s.row, { alignItems: "flex-start", padding: 12, borderRadius: 12, backgroundColor: colors.errorSurface }]}>
                <Feather name="alert-circle" size={18} color={colors.error} />
                <Text style={[s.small, { flex: 1, color: colors.error }]}>
                  <Text style={{ fontWeight: "700" }}>This file has already been uploaded. </Text>
                  Click the “X” button to delete the duplicate, or adjust the number of copies in Options if you need multiple copies.
                </Text>
              </View>
            )}
            {!remaining.length && <Button
              title="Continue to options"
              disabled={busy}
              onPress={() => router.push("/options")}
            />}
          </View>
        ) : undefined
      }
    >
      {count === 0 && (
        <Card
          tint
          style={{
            alignItems: "center",
            paddingVertical: 26,
            borderColor: colors.sage,
            borderStyle: "dashed",
          }}
        >
          <Art name="upload" size={40} />
          <Text style={s.cardTitle}>Select your files</Text>
          <Text style={s.small}>
            PDF, JPG, PNG, or WebP · up to 5 files · {app.maxUploadBytes / 1024 / 1024} MB each
          </Text>
          <Text style={s.small}>Each image prints as one page.</Text>
          <View style={{ alignSelf: "stretch" }}>
            <Button
              title={
                remaining.length ? "Choose replacement files" : "Choose files"
              }
              disabled={busy}
              onPress={() => void run(pick)}
            />
          </View>
        </Card>
      )}
      {count > 0 && (
        <Card>
          <Text style={s.cardTitle}>{fileCount(count)} selected</Text>
          {count > 1 && (
            <Text style={s.small}>
              Page ranges run across these files in the order shown.
            </Text>
          )}
          <FileRows busy={busy} />
          {count < 5 && (
            <>
              <Button
                title={
                  remaining.length
                    ? "Choose replacement files"
                    : "Add more files"
                }
                secondary
                disabled={busy}
                onPress={() => void run(pick)}
              />
              <Text style={s.small}>
                Up to 5 files · {app.maxUploadBytes / 1024 / 1024} MB each
              </Text>
            </>
          )}
        </Card>
      )}
      {busy && progress && (
        <>
          <UploadProgress {...progress} />
          {filePercent > 0 && (
            <Text style={s.small}>
              {filePercent < 100 ? `${filePercent}% of current file sent` : "Checking file…"}
            </Text>
          )}
        </>
      )}
      {uploadError && (
        <Card>
          <Text accessibilityRole="alert" style={{ color: colors.error }}>
            {uploadError}
          </Text>
          <Text style={s.body}>
            {fileCount(remaining.length)}{" "}
            {remaining.length === 1 ? "still needs" : "still need"} uploading.
          </Text>
          {remaining.map((asset, index) => (
            <Text
              key={index}
              style={s.small}
              numberOfLines={2}
              accessibilityLabel={asset.name}
            >
              {asset.name}
            </Text>
          ))}
          <Button
            title="Retry remaining files"
            secondary
            disabled={busy}
            onPress={() => void run(() => upload(remaining))}
          />
          {count > 0 && (
            <Button
              title={"Continue with " + fileCount(count)}
              disabled={busy}
              onPress={() => {
                setRemaining([]);
                setUploadError("");
                router.push("/options");
              }}
            />
          )}
        </Card>
      )}
    </Frame>
  );
}
function Options() {
  const s = useStyles();
  const { colors } = useAppearance();
  const app = useApp();
  const { settings } = app.draft;
  const [showFiles, setShowFiles] = useState(false);
  const [invalidCopies, setInvalidCopies] = useState<string | null>(null);
  const [rangeMode, setRangeMode] = useState<"All" | "Custom">(() =>
    app.draft.settings.pageRange?.trim() ? "Custom" : "All",
  );
  const [customRange, setCustomRange] = useState(
    app.draft.settings.pageRange || "",
  );
  const customEmpty =
    rangeMode === "Custom" && !app.draft.settings.pageRange?.trim();
  const copiesError = invalidCopies !== null;
  const quoteBody = JSON.stringify({
    shopId: app.draft.shop?._id,
    fileIds: app.draft.files.map((f) => f._id),
    settings: app.draft.settings,
    requestKey: app.draft.requestKey,
  });
  const quote = useQuote(
    quoteBody,
    !!app.draft.shop &&
      !!app.draft.files.length &&
      !customEmpty &&
      !copiesError,
  );
  const rangeError =
    quote.status === "error" && /page|range/i.test(quote.error || "");
  if (!app.draft.shop || !app.draft.files.length)
    return <Redirect href="/upload" />;
  const files = app.draft.files;
  const pages = files.reduce((sum, file) => sum + file.pages, 0);
  const breakdown =
    quote.status === "success" && quote.quote
      ? pricingSummary(quote.quote, settings)
      : null;
  const change = (data: Partial<typeof settings>) => {
    app.setDraft((d) => ({ ...d, settings: { ...d.settings, ...data } }));
  };
  function editCopies(text: string) {
    const value = text.trim();
    const copies = Number(value);
    if (!/^\d+$/.test(value) || copies < 1 || copies > 100) {
      setInvalidCopies(text);
      return;
    }
    setInvalidCopies(null);
    change({ copies });
  }
  const shop = app.shops.find((item) => item._id === app.draft.shop?._id) ?? app.draft.shop;
  const colorAvailable = !shop.acceptsGcash || hasColorRange(shop);
  const notesHelp = "Add instructions the shop should review with your files.";
  return (
    <Frame
      title="Print options"
      bookingStep="Options"
      back="/upload"
      backLabel="Files"
      footer={
        <View style={{ gap: 6 }}>
          {breakdown && (
            <Text style={s.small}>
              {breakdown.title} · {breakdown.equation}
            </Text>
          )}
          <View style={[s.between, { flexWrap: "wrap" }]}>
            <View style={{ flexGrow: 1, gap: 2 }}>
              <Text style={s.small}>Estimated total</Text>
              <Text style={s.cardTitle}>
                {quote.status === "success" && quote.quote
                  ? moneyRange(quote.quote.amount, quote.quote.amountMax)
                  : copiesError
                    ? "Check copies"
                    : customEmpty
                      ? "Choose pages"
                      : quote.status === "loading"
                        ? "Calculating…"
                        : "Unavailable"}
              </Text>
            </View>
            <View style={{ flexGrow: 1 }}>
              <Button
                title="Review print request"
                disabled={quote.status !== "success"}
                onPress={() => {
                  if (quote.status === "success" && quote.quote) {
                    router.push({
                      pathname: "/review",
                      params: { amount: String(quote.quote.amount), ...(quote.quote.amountMax === undefined ? {} : { amountMax: String(quote.quote.amountMax) }) },
                    });
                  }
                }}
              />
            </View>
          </View>
        </View>
      }
    >
      <Card style={{ paddingVertical: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Selected documents"
          accessibilityState={{ expanded: showFiles }}
          aria-expanded={showFiles}
          onPress={() => setShowFiles(!showFiles)}
          style={[s.between, { minHeight: 44 }]}
        >
          <View style={[s.row, { flex: 1 }]}>
            <Feather name="file-text" size={18} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={s.fieldLabel} numberOfLines={2}>
                {files.length === 1
                  ? files[0].name
                  : fileCount(files.length) + " selected"}
              </Text>
              <Text style={s.small}>
                {pages} {pages === 1 ? "page" : "pages"} in total
              </Text>
            </View>
          </View>
          <DisclosureChevron expanded={showFiles} />
        </Pressable>
        {showFiles && <FileRows />}
      </Card>
      <Card>
        <Text style={s.fieldLabel}>Page range</Text>
        <Segments
          values={["All", "Custom"] as const}
          value={rangeMode}
          onChange={(mode) => {
            setRangeMode(mode);
            change({ pageRange: mode === "All" ? "" : customRange });
          }}
        />
        {rangeMode === "Custom" ? (
          <>
            <Field
              label="Pages to print"
              value={settings.pageRange}
              placeholder="e.g. 1-3, 4-10"
              onChangeText={(pageRange) => {
                setCustomRange(pageRange);
                change({ pageRange });
              }}
              maxLength={100}
            />
            <Text style={s.small}>
              Enter pages or ranges separated by commas. Number pages across
              files in upload order
              {` (1–${pages}).`}
            </Text>
            {customEmpty && (
              <Text style={s.small}>
                Enter a page range to see your estimate.
              </Text>
            )}
          </>
        ) : null}
        {rangeError && (
          <Text accessibilityRole="alert" style={{ color: colors.error }}>
            {quote.error}
          </Text>
        )}
      </Card>
      <Card>
        <Text style={s.fieldLabel}>Paper size</Text>
        <Segments
          values={["A4", "Letter", "Legal"] as const}
          value={settings.paper}
          onChange={(paper) => change({ paper })}
        />
        <View style={s.rule} />
        <Text style={s.fieldLabel}>Color mode</Text>
        <Segments
          values={colorAvailable ? ["Black & white", "Color"] : ["Black & white"]}
          value={settings.color}
          onChange={(color) => change({ color })}
        />
        {!colorAvailable && <Text style={s.small}>This shop hasn’t set a color price range yet.</Text>}
        <View style={s.rule} />
        <Field
          label="Copies"
          value={invalidCopies ?? String(settings.copies)}
          onChangeText={editCopies}
          inputMode="numeric"
          selectTextOnFocus
          accessibilityHint="Enter 1 to 100 copies."
          placeholder="1–100"
          style={copiesError ? { borderColor: colors.error } : undefined}
        />
        {copiesError && (
          <Text
            accessibilityRole="alert"
            style={[s.small, { color: colors.error }]}
          >
            Enter a whole number from 1 to 100.
          </Text>
        )}
      </Card>
      <View style={{ gap: 6 }}>
        <Field
          label="Notes for the shop (optional)"
          accessibilityHint={notesHelp}
          value={app.draft.notes}
          onChangeText={(notes) => app.setDraft((d) => ({ ...d, notes }))}
          multiline
          maxLength={500}
        />
        <Text style={s.small}>{notesHelp}</Text>
      </View>

      {quote.status === "error" && (
        <Card>
          {!rangeError && (
            <Text accessibilityRole="alert" style={{ color: colors.error }}>
              {quote.error}
            </Text>
          )}
          <Button title="Retry estimate" secondary onPress={quote.retry} />
          {!rangeError && (
            <LinkText
              onPress={() =>
                router.navigate({
                  pathname: "/shops",
                  params: { view: "open" },
                })
              }
            >
              Choose another shop
            </LinkText>
          )}
        </Card>
      )}
    </Frame>
  );
}
function Review({ amount, amountMax }: { amount: string; amountMax?: string }) {
  const s = useStyles();
  const { colors } = useAppearance();
  const app = useApp(),
    { busy, run } = useAction();
  const [reviewedAmount, setReviewedAmount] = useState(Number(amount) || 0);
  const [reviewedMax, setReviewedMax] = useState(() => amountMax && Number(amountMax) >= Number(amount) && Number.isFinite(Number(amountMax)) ? Number(amountMax) : undefined);
  const [priceNotice, setPriceNotice] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  if (submitted)
    return <Redirect href={{ pathname: "/order", params: { id: submitted } }} />;
  if (!app.draft.shop || !app.draft.files.length)
    return <Redirect href="/shops" />;
  const { draft } = app;
  if (!amount.trim() || !Number.isFinite(Number(amount)) || Number(amount) < 0)
    return <Redirect href="/options" />;
  const shop = app.shops.find((item) => item._id === draft.shop?._id) ?? app.draft.shop;
  const gcash = Boolean(shop.acceptsGcash);
  const pickupAt = fromManilaInput(draft.pickupTime ?? "");
  const schedule = parseShopHours(shop.hours);
  const pickupValid = Boolean(pickupAt && Date.parse(pickupAt) > now && withinShopHours(schedule, Date.parse(pickupAt)));
  async function submit() {
    if (!pickupAt || Date.parse(pickupAt) <= Date.now()) throw new Error("Choose a pickup date and time in the future.");
    if (!withinShopHours(schedule, Date.parse(pickupAt))) throw new Error("Choose a pickup time during the shop’s opening hours.");
    const current = api.captureSession();
    let result: Awaited<ReturnType<typeof placeBooking>>;
    try {
      result = await placeBooking(draft, reviewedAmount, (body) =>
        api.request<Order>("/orders", { method: "POST", body }), gcash ? "gcash" : "pickup",
        reviewedMax,
      );
    } catch (error) {
      if ((error as { code?: string }).code === "PAYMENT_METHOD_CHANGED") {
        await app.refresh(true, true);
        setPriceNotice("The shop changed its payment method. Check the payment details before continuing.");
        return;
      }
      throw error;
    }
    if (!current()) return;
    if (!result.order) {
      setReviewedAmount(result.amount);
      setReviewedMax(result.amountMax);
      setPriceNotice(
        "The shop updated its rates. Review the new estimate before sending your request.",
      );
      return;
    }
    const order = result.order;
    setSubmitted(order._id);
    app.completeBooking(order, draft.requestKey);
    void app.refresh();
  }
  return (
    <Frame
      title="Review print request"
      bookingStep="Review"
      back="/options"
      backLabel="Options"
      footer={
        <View style={{ gap: 8 }}>
          {!!priceNotice && (
            <Text accessibilityRole="alert" style={s.body}>
              {priceNotice}
            </Text>
          )}
          <View style={[s.between, { flexWrap: "wrap" }]}>
            <View style={{ flexGrow: 1, gap: 2 }}>
              <Text style={s.small}>Estimated total</Text>
              <Text style={s.cardTitle}>{moneyRange(reviewedAmount, reviewedMax)}</Text>
            </View>
            <View style={{ flexGrow: 1 }}>
              <Button
                title="Send print request"
                loading={busy}
                disabled={!pickupValid}
                onPress={() => void run(submit)}
              />
            </View>
          </View>
        </View>
      }
    >
      <Card>
        <View style={s.row}>
          <Feather name="calendar" size={20} color={colors.primary} />
          <Text style={s.cardTitle}>Pickup date & time</Text>
        </View>
        <PickupSlots schedule={schedule} now={now} value={draft.pickupTime ?? ""} disabled={busy}
          onChange={(pickupTime) => app.setDraft((current) => ({ ...current, pickupTime }))} />
        {pickupAt && pickupValid && (
          <View style={[s.row, { padding: 12, borderRadius: 12, backgroundColor: colors.successSurface }]}>
            <Feather name="check-circle" size={18} color={colors.success} />
            <Text style={[s.fieldLabel, { color: colors.success, flex: 1 }]} accessibilityLiveRegion="polite">
              {pickupTimeLabel(pickupAt)}
            </Text>
          </View>
        )}
        {!!draft.pickupTime && !pickupValid && (
          <Text accessibilityRole="alert" style={s.error}>
            {pickupAt && Date.parse(pickupAt) <= now
              ? "That pickup time has passed. Enter a later time."
              : "Enter a pickup time during shop hours, before closing."}
          </Text>
        )}
        <Text style={s.small}>Wait for the shop to mark your order ready before collecting.</Text>
      </Card>
      <Card>
        <View style={s.between}>
          <Text style={s.fieldLabel}>Pickup shop</Text>
          <LinkText
            onPress={() =>
              router.navigate({ pathname: "/shops", params: { view: "open" } })
            }
          >
            Change shop
          </LinkText>
        </View>
        <Text style={s.cardTitle}>{shop.name}</Text>
        <Text style={s.body}>{shop.locationAddress || shop.address}</Text>
        <Text style={s.small}>The shop will review your files and send a final quote before payment.</Text>
        {app.workspace?._id !== shop._id && <>
          <Text style={s.small}>Have questions? Message the shop directly or ask at pickup.</Text>
          <LinkText onPress={() => router.push({ pathname: "/conversation", params: { peer: shop._id } })}>Message shop</LinkText>
        </>}
      </Card>
      <Card>
        <View style={s.between}>
          <Text style={s.cardTitle}>Documents</Text>
          <LinkText onPress={() => router.dismissTo("/upload")}>
            Edit files
          </LinkText>
        </View>
        {draft.files.map((file) => (
          <View key={file._id} style={s.row}>
            <Feather name="file-text" size={18} color={colors.primary} />
            <Text style={[s.body, { flex: 1 }]}>{file.name}</Text>
            <Text style={s.small}>
              {file.pages} {file.pages === 1 ? "page" : "pages"}
            </Text>
          </View>
        ))}
      </Card>
      <Card>
        <View style={s.between}>
          <Text style={s.cardTitle}>Print settings</Text>
          <LinkText onPress={() => router.dismissTo("/options")}>
            Edit options
          </LinkText>
        </View>
        <Pair
          label="Paper and color"
          value={draft.settings.paper + " · " + draft.settings.color}
        />
        <Pair label="Pages" value={draft.settings.pageRange || "All pages"} />
        <Pair label="Copies" value={String(draft.settings.copies)} />
        {!!draft.notes.trim() && (
          <View style={{ gap: 4 }}>
            <Text style={s.fieldLabel}>Notes for the shop</Text>
            <Text style={s.body}>{draft.notes.trim()}</Text>
          </View>
        )}
      </Card>
    </Frame>
  );
}
function Orders({ view }: { view?: string }) {
  const s = useStyles();
  const { orders, loading } = useApp();
  const filter = view === "history" ? "History" : "Active";
  const list = orders.filter((o) =>
    filter === "Active" ? isActiveOrder(o) : isTerminalOrder(o),
  );
  return (
    <Frame title="Orders" tab="Orders">
      <Segments
        values={["Active", "History"]}
        value={filter}
        onChange={(next) =>
          router.setParams({ view: next === "History" ? "history" : undefined })
        }
      />
      {list.map((o) => (
        <OrderCard
          key={o._id}
          order={o}
          from={filter === "History" ? "history" : "active"}
        />
      ))}
      {!list.length && loading && <Text style={s.small}>Loading orders…</Text>}
      {!list.length && !loading && (
        <Card>
          <Text style={s.cardTitle}>
            {filter === "Active" ? "No active orders" : "No order history yet"}
          </Text>
          <Text style={s.muted}>
            {filter === "Active"
              ? "Choose a shop to start a print order."
              : "Completed, cancelled and rejected orders appear here."}
          </Text>
          {filter === "Active" && (
            <LinkText onPress={() => router.navigate("/shops")}>
              Browse shops →
            </LinkText>
          )}
        </Card>
      )}
    </Frame>
  );
}
function OrderDetails({ id, from }: { id: string; from?: string }) {
  const s = useStyles();
  const back =
    from === "home"
      ? "/home"
      : from === "history"
        ? { pathname: "/orders" as const, params: { view: "history" } }
        : "/orders";
  const backLabel =
    from === "home" ? "Print" : from === "history" ? "History" : "Orders";
  const app = useApp(),
    { busy, run } = useAction();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const [cancelling, setCancelling] = useState<{
    id: string;
    reason: string;
  } | null>(null);
  const order = app.orders.find((o) => o._id === id);
  if (!order)
    return (
      <Frame title="Order" tab="Orders" back={back} backLabel={backLabel}>
        <Text style={s.muted}>
          {app.loading
            ? "Loading order…"
            : "Order unavailable. Refresh your orders."}
        </Text>
      </Frame>
    );
  return (
    <Frame
      title={cashUnderReview(order) || order.status === "Awaiting payment" || order.status === "Awaiting quote" ? paymentLabel(order) : stage(order.status)}
      subtitle={orderCode(order._id) + " · " + order.shop.name}
      tab="Orders"
      back={back}
      backLabel={backLabel}
    >
      {isCancelledOrRejected(order) && <OrderOutcome order={order} />}
      {order.status === "Awaiting quote" && <Card tint>
        <Text style={s.body}>The shop will review your files and send the final price here. You can pay once the quote arrives.</Text>
        <Pair label="Estimated total" value={orderTotal(order)} />
        {order.requestedPickupAt && <Pair label="Requested pickup" value={pickupTimeLabel(order.requestedPickupAt)} />}
      </Card>}
      {order.status === "Awaiting payment" && order.paymentMethod === "gcash" && (
        <CustomerGcashPayment key={order._id} order={order} busy={busy}
          submit={(reference) => void run(async () => {
            const updated = await api.request<Order>(`/orders/${order._id}/gcash-reference`, {
              method: "POST",
              body: JSON.stringify({ reference }),
            });
            app.setOrders((previous) => previous.map((item) => item._id === updated._id ? updated : item));
            await app.refresh(true, true);
          })} />
      )}
      {order.status === "Queued" && !cashUnderReview(order) && (
        <Text style={s.muted}>
          The shop is reviewing your files and print settings.
        </Text>
      )}
      {order.readyAt && order.status === "Ready for pickup" && (
        <Card tint>
          <Text style={s.cardTitle}>Pickup code</Text>
          <Text style={s.body}>
            Your prints are ready. Show this code at the shop.
          </Text>
          <Text selectable style={s.pickupCode}>
            {order.pickupCode}
          </Text>
        </Card>
      )}
      {order.paymentMethod === "gcash" &&
        (order.status === "Ready for pickup" || order.pickupConfirmation) && (
          <Card>
            <PickupConfirmation order={order} side="customer" busy={busy} onConfirm={() => void run(async () => {
              const updated = await api.request<Order>(`/orders/${order._id}/confirm-pickup`, { method: "POST" });
              app.setOrders((previous) => previous.map((item) => item._id === updated._id ? updated : item));
              await app.refresh(true, true);
            })} />
          </Card>
        )}
      {canEstimatePickup(order) && !cashUnderReview(order) && (order.estimatedPickupAt || !order.requestedPickupAt) && (
        <Card tint>
          <Text style={s.cardTitle}>Estimated pickup</Text>
          <Text style={s.body}>
            {order.estimatedPickupAt
              ? pickupTimeLabel(order.estimatedPickupAt)
              : "Waiting for the shop’s pickup estimate."}
          </Text>
          <Text style={s.small}>
            {order.estimatedPickupAt &&
            Date.parse(order.estimatedPickupAt) <= now
              ? "This estimate has passed. The shop is still preparing your documents. "
              : ""}
            Times are in Philippine time. Wait for Ready for pickup before
            collecting.
          </Text>
        </Card>
      )}
      <Card>
        <Text style={s.cardTitle}>{order.shop.name}</Text>
        <Text style={s.body}>
          {order.shop.locationAddress || order.shop.address}
        </Text>
        {app.workspace?._id !== order.shop._id && <>
          <Text style={s.small}>Have questions? Message the shop directly or ask at pickup.</Text>
          <LinkText onPress={() => router.push({ pathname: "/conversation", params: { peer: order.shop._id } })}>Message shop</LinkText>
        </>}
        {order.status === "Ready for pickup" && (
          <LinkText
            onPress={() => {
              void Linking.openURL(shopMapUrl(order.shop)).catch(() =>
                app.setError("Couldn’t open Maps. Please try again."),
              );
            }}
          >
            Get pickup directions →
          </LinkText>
        )}
        {order.shop.contact && (
          <LinkText
            onPress={() => {
              void Linking.openURL("tel:" + order.shop.contact).catch(() =>
                app.setError(
                  "Couldn’t open the dialer. The shop number is " +
                    order.shop.contact +
                    ".",
                ),
              );
            }}
          >
            Contact shop
          </LinkText>
        )}
      </Card>
      <Card>
        <Text style={s.cardTitle}>Order summary</Text>
        {order.files.map((file) => (
          <Text key={file.upload} style={s.body}>
            {file.name}
          </Text>
        ))}
        <Pair
          label="Print setup"
          value={order.settings.paper + " · " + order.settings.color}
        />
        <Pair label="Copies" value={String(order.settings.copies)} />
        {order.requestedPickupAt && order.status !== "Awaiting quote" && <Pair label="Requested pickup" value={pickupTimeLabel(order.requestedPickupAt)} />}
        {order.settings.sides === "Double-sided" && (
          <Pair label="Sides" value={order.settings.sides} />
        )}
        {order.settings.pageRange && (
          <Pair label="Page range" value={order.settings.pageRange} />
        )}
        <Pair
          label={
            order.printQuote && !order.printQuote.offeredAt
              ? "Estimated total"
              : isCancelledOrRejected(order)
              ? "Original quoted total"
              : order.paymentStatus === "paid"
                ? "Amount paid"
                : order.paymentMethod === "gcash" ? "GCash total" : cashUnderReview(order) ? "Reported cash amount" : "Due on pickup"
          }
          value={orderTotal(order)}
        />
      </Card>
      {order.paymentMethod !== "gcash" && <CustomerCashPickup key={order._id} order={order} busy={busy} onConfirm={() => run(async () => {
        const updated = await api.request<Order>(`/orders/${order._id}/cash-pickup`, { method: "POST" });
        app.setOrders((previous) => previous.map((item) => item._id === updated._id && !item.cashConfirmation ? updated : item));
        await app.refresh(true, true);
      })} />}
      {canEndOrder(order) &&
        (cancelling?.id === order._id ? (
          <EndOrderPanel
            gcash={order.paymentMethod === "gcash"}
            reason={cancelling.reason}
            onReason={(reason) => setCancelling({ id: order._id, reason })}
            busy={busy}
            onKeep={() => setCancelling(null)}
            onConfirm={() =>
              void run(async () => {
                let updated: Order;
                try {
                  updated = await api.request<Order>(
                    "/orders/" + order._id + "/cancel",
                    {
                      method: "POST",
                      body: JSON.stringify({ reason: cancelling.reason }),
                    },
                  );
                } catch (error) {
                  if ((error as { status?: number }).status === 409) {
                    setCancelling(null);
                    await app.refresh(true).catch(() => {});
                    throw new Error(
                      "This order can no longer be cancelled. Review the latest payment and order status.",
                    );
                  }
                  throw error;
                }
                app.setOrders((list) =>
                  list.map((item) =>
                    item._id === updated._id ? updated : item,
                  ),
                );
                setCancelling(null);
                void app
                  .refresh(true)
                  .catch((error) => app.setError(error.message));
              })
            }
          />
        ) : (
          <Button
            title="Cancel order"
            secondary
            disabled={busy}
            onPress={() => setCancelling({ id: order._id, reason: "" })}
          />
        ))}
      {order.status === "Printing" && !cashUnderReview(order) ? (
        <Text style={s.small}>
          Printing has started. Contact the shop if you need help with this
          order.
        </Text>
      ) : null}
      {!order.shop.hidden && (
        <BookmarkButton shopId={order.shop._id} name={order.shop.name} labeled />
      )}
    </Frame>
  );
}
function Profile() {
  const s = useStyles();
  const { colors } = useAppearance();
  const app = useApp();
  const { busy: savingDetails, run: saveDetails } = useAction();
  const { busy: savingSettings, run: saveSettings } = useAction();
  const { busy: enablingAlerts, run: enableAlerts } = useAction();
  const { busy: signingOut, run: signOut } = useAction();
  const user = app.user!;
  const [section, setSection] = useState(""),
    [name, setName] = useState(user.name),
    [phone, setPhone] = useState(user.phone || ""),
    [paper, setPaper] = useState(user.defaultPaper);
  const [saved, setSaved] = useState("");
  function toggleSection(next: string) {
    const target = section === next ? "" : next;
    setSection(target);
    setSaved("");
  }
  const initials = user.name
    .split(" ")
    .map((x) => x[0])
    .slice(0, 2)
    .join("");
  const sectionContent = (
    <MotionReveal key={section} style={{ gap: 16, paddingVertical: 12 }}>
      {section === "Edit personal details" && (
        <View style={{ gap: 16 }}>
          <Field label="Full name" value={name} onChangeText={setName} />
          <Field
            label="Mobile number"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            maxLength={24}
          />
          <Button
            title="Save details"
            disabled={
              !name.trim() ||
              (name.trim() === user.name && phone === (user.phone || ""))
            }
            loading={savingDetails}
            onPress={() =>
              void saveDetails(async () => {
                if (!validPhone(phone)) throw new Error(mobileNumberMessage);
                await app.updateProfile({ name, phone });
                setSaved("Details saved.");
              })
            }
          />
        </View>
      )}

      {section === "Notifications" && (
        <View style={{ gap: 16 }}>
          <Text style={s.body}>
            {Platform.OS === "web"
              ? "Your pickup updates appear in Orders. Phone alerts are available in the PaPrint mobile app."
              : app.notificationMessage ||
                "Your pickup updates appear in Orders. Enable phone alerts to get notified."}
          </Text>
          {Platform.OS !== "web" && (
            <Button
              title="Enable phone alerts"
              secondary
              loading={enablingAlerts}
              onPress={() => void enableAlerts(app.enableNotifications)}
            />
          )}
        </View>
      )}

      {section === "Printing preferences" && (
        <View style={{ gap: 16 }}>
          <Text style={s.cardTitle}>Default paper</Text>
          <Segments
            values={["A4", "Letter", "Legal"] as const}
            value={paper}
            onChange={setPaper}
          />
          <Button
            title="Save settings"
            disabled={paper === user.defaultPaper}
            loading={savingSettings}
            onPress={() =>
              void saveSettings(async () => {
                await app.updateProfile({ defaultPaper: paper });
                setSaved("Settings saved.");
              })
            }
          />
        </View>
      )}
      {section === "Appearance" && <AppearanceSettings />}
      {section === "Help & support" && (
        <View style={{ gap: 16 }}>
          <Text style={s.cardTitle}>Printing with PaPrint</Text>
          <Text style={s.body}>
            Choose a shop, upload your files, and set your print options.
            The shop will send a quote before you pay.
          </Text>
          <Text style={s.body}>
            Track your order from Preparing to Printing to Ready for pickup.
            Your pickup code appears when your prints are ready.
          </Text>
          <Text style={s.small}>
            For an order issue, use the contact details on your shop’s page.
          </Text>
        </View>
      )}
      {section === "Terms & privacy" && (
        <View style={{ gap: 16 }}>
          <Text style={s.cardTitle}>Data &amp; privacy notice</Text>
          <Text style={s.body}>
            Account details, preferences and orders are stored for this app.
            Your print files are private to your account and the assigned shop. Owner
            ID photos and previously submitted registration documents are available to the shop owner and
            authorized reviewers.
          </Text>
        </View>
      )}
      {saved ? <SuccessNotice>{saved}</SuccessNotice> : null}
    </MotionReveal>
  );
  return (
    <Frame
      title="Profile"
      subtitle="Your account, preferences and support."
      back="/home"
      backAction={() => router.canGoBack() ? router.back() : router.replace("/home")}
    >
      <Card>
        <View style={[s.row, { gap: 14 }]}>
          <View style={[s.avatar, { borderRadius: 18 }]}>
            <Text
              style={{ color: colors.primary, fontWeight: "700", fontSize: 18 }}
            >
              {initials}
            </Text>
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={s.cardTitle}>{user.name}</Text>
            <Text style={s.small}>
              {user.email}
              {user.phone ? " · " + user.phone : ""}
            </Text>
          </View>
        </View>
        <View style={s.rule} />
        <LinkText onPress={() => toggleSection("Edit personal details")}>
          {section === "Edit personal details"
            ? "Hide personal details ↑"
            : "Edit personal details →"}
        </LinkText>
        {section === "Edit personal details" && sectionContent}
      </Card>
      <Card>
        {(
          [
            ["Appearance", "moon"],
            ["Notifications", "bell"],
            ["Printing preferences", "sliders"],
            ["Help & support", "help-circle"],
            ["Terms & privacy", "shield"],
          ] as const
        ).map(([label, icon]) => (
          <View key={label} style={{ gap: 8 }}>
            <Pressable
              accessibilityLabel={label}
              accessibilityRole="button"
              accessibilityState={{ expanded: section === label }}
              aria-expanded={section === label}
              onPress={() => toggleSection(label)}
              style={[s.between, { minHeight: 44 }]}
            >
              <View style={[s.row, { flex: 1, gap: 12 }]}>
                <Feather name={icon} size={17} color={colors.sage} />
                <Text
                  style={[
                    s.body,
                    { flexShrink: 1 },
                    section === label && { color: colors.primary },
                  ]}
                >
                  {label}
                </Text>
              </View>
              <DisclosureChevron expanded={section === label} />
            </Pressable>
            {section === label && sectionContent}
          </View>
        ))}
      </Card>

      {user.accountType === "owner" && (
        <Button
          title="Switch to shop workspace"
          secondary
          onPress={() => router.push("/workspace")}
        />
      )}
      <Button
        title="Log out"
        secondary
        loading={signingOut}
        onPress={() =>
          void signOut(async () => {
            await app.signOut();
            router.replace("/login");
          })
        }
      />
    </Frame>
  );
}
function UnavailableDraft() {
  const s = useStyles();
  const app = useApp();
  return (
    <Frame title="Choose another shop" back="/home" backLabel="Print">
      <Card>
        <Text style={s.body}>This shop is no longer taking print requests.</Text>
        {!!app.draft.files.length && (
          <Text style={s.small}>You can move your files and print settings to another shop.</Text>
        )}
        <Button title="Find an open shop" onPress={() => router.replace({ pathname: "/shops", params: { view: "open" } })} />
      </Card>
    </Frame>
  );
}
function AccountRoute() {
  const params = useLocalSearchParams<{
    page?: string;
    id?: string;
    amount?: string;
    amountMax?: string;
    view?: string;
    status?: string;
    from?: string;
    staff?: string;
    peer?: string;
  }>();
  const app = useApp();
  const screen = typeof params.page === "string" ? params.page : "home";
  if (app.restoring) return <AccountLoading />;
  if (app.user?.needsProfile) return <CompleteCustomerProfile />;
  if (!app.user)
    return screen === "signup" ? (
      <AccountScreen signup />
    ) : screen === "login" ? (
      <AccountScreen key={params.staff} staff={params.staff === "1"} />
    ) : (
      <Redirect href="/login" />
    );
  if (screen === "login" || screen === "signup")
    return (
      <Redirect
        href={
          app.user.accountType === "admin"
            ? "/admin"
            : app.user.accountType === "owner"
              ? "/workspace"
              : "/home"
        }
      />
    );
  if (app.user.accountType === "admin")
    return screen === "admin" ? (
      <Admin id={params.id || ""} status={params.status} />
    ) : (
      <Redirect href="/admin" />
    );
  if (screen === "admin") return <Redirect href="/" />;
  if (app.draft.shop && ["upload", "options", "review"].includes(screen)) {
    if (!app.shopsReady && !app.refreshError) return <AccountLoading />;
    if (app.shopsReady && !app.shops.some((item) => item._id === app.draft.shop?._id && item.open))
      return <UnavailableDraft />;
  }
  switch (screen) {
    case "home":
      return <Home />;
    case "shops":
      return <Shops view={params.view} />;
    case "shop":
      return <ShopDetails id={params.id || ""} from={params.from} />;
    case "upload":
      return <Upload />;
    case "options":
      return <Options />;
    case "review":
      return <Review amount={params.amount || ""} amountMax={params.amountMax} />;
    case "gcash":
      return (
        <Redirect
          href={{
            pathname: "/review",
            params: { amount: params.amount || "" },
          }}
        />
      );
    case "orders":
      return <Orders view={params.view} />;
    case "order":
      return <OrderDetails id={params.id || ""} from={params.from} />;
    case "profile":
      return <Profile />;
    case "messages":
    case "conversation":
      return <Frame title={params.peer ? "" : "Messages"} tab="Messages" fill>
        <Messages peer={typeof params.peer === "string" ? params.peer : undefined}
          open={(peer) => router.push({ pathname: "/conversation", params: { peer } })}
          back={() => router.dismissTo("/messages")} />
      </Frame>;
    case "workspace":
      return app.user.accountType === "owner" ? (
        <Workspace view={params.view || "Overview"} id={params.id || ""} peer={params.peer} />
      ) : (
        <Redirect href="/profile" />
      );
    default:
      return <Redirect href="/home" />;
  }
}
export default function Screen() {
  const { user } = useApp();
  // Reset account-owned screen state without remounting the navigation stack.
  return (
    <AccountRoute
      key={user ? user.id + ":" + user.accountType : "signed-out"}
    />
  );
}
