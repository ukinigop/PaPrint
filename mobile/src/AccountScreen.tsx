import React, { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Link, router } from "expo-router";
import * as Crypto from "expo-crypto";
import { Text } from "./ui";
import { MotionButton, useQuietMotion } from "./motion";
import Animated from "react-native-reanimated";
import { useAppearance } from "./Appearance";
import { useStyles } from "./styles";
import { Art, Card, Field, LinkText } from "./design";
import { useApp } from "./state";
import * as api from "./api";
import type { Account } from "./types";
import { Brand } from "./Brand";
import Feather from "@expo/vector-icons/Feather";
import { StudioPrint } from "./Studio";
import {
  passwordRequirements,
  signupValidation,
  validEmail,
  validPhone,
  mobileNumberMessage,
} from "./accountValidation";

function PasswordEye({
  visible,
  label,
  onPress,
}: {
  visible: boolean;
  label: string;
  onPress: () => void;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={(visible ? "Hide " : "Show ") + label}
      onPress={onPress}
      style={s.eyeButton}
    >
      <Feather
        name={visible ? "eye-off" : "eye"}
        size={18}
        color={colors.muted}
      />
    </Pressable>
  );
}

function SignInOption({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        s.between,
        {
          minHeight: 46,
          paddingHorizontal: 12,
          gap: 12,
          borderRadius: 8,
          backgroundColor: pressed ? colors.soft : "transparent",
        },
      ]}
    >
      <Text style={[s.fieldLabel, { flex: 1 }]}>{label}</Text>
      <Feather
        accessible={false}
        name="chevron-right"
        size={16}
        color={colors.muted}
      />
    </Pressable>
  );
}

export function AccountScreen({
  signup = false,
  staff = false,
}: {
  signup?: boolean;
  staff?: boolean;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const wide = useWindowDimensions().width >= 860;
  const customerSignIn = !signup && !staff;
  const { setUser, error: initialError } = useApp();
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [phone, setPhone] = useState(""),
    [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState("");
  const [show, setShow] = useState(false),
    [showConfirmation, setShowConfirmation] = useState(false),
    [agree, setAgree] = useState(false),
    [privacy, setPrivacy] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(initialError);
  const lock = useRef(false);
  const confirmationInput = useRef<import("react-native").TextInput>(null);
  async function googleSignIn() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const { enabled } = await api.request<{ enabled: boolean }>(
        "/auth/google",
      );
      if (!enabled)
        throw new Error("Google sign-in is being set up. Try again later.");
      const start = `${api.baseUrl}/api/auth/google/start`;
      if (Platform.OS === "web") {
        window.location.assign(start);
        return;
      }
      const { openAuthSessionAsync } = await import("expo-web-browser");
      const verifier = Crypto.randomUUID() + Crypto.randomUUID();
      const challenge = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        verifier,
      );
      const result = await openAuthSessionAsync(
        `${start}?native=${challenge}`,
        "paprint://google-auth",
      );
      if (result.type !== "success") return;
      const query = new URL(result.url).searchParams;
      const ticket = query.get("ticket");
      if (ticket) {
        const user = await api.finishGoogleSignIn(ticket, verifier);
        setUser(user);
      } else if (query.get("google") === "email") {
        setError("Use a Gmail or Google Workspace account to continue.");
      } else if (query.get("google") !== "cancelled") {
        setError("Google sign-in did not finish. Try again.");
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Google sign-in did not finish. Try again.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function submit() {
    if (lock.current) return;
    if (
      !email.trim() ||
      !password ||
      (signup && (!name.trim() || !phone.trim()))
    ) {
      setError("Please fill in all fields.");
      return;
    }
    if (signup) {
      if (!validEmail(email)) {
        setError("Enter a valid email address.");
        return;
      }
      const message = signupValidation(phone, password, confirmation);
      if (message) {
        setError(message);
        return;
      }
    }
    if (signup && !agree) {
      setError("Please read and acknowledge the preview data notice.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api.request<{ token: string; user: Account }>(
        signup ? "/auth/signup" : "/auth/login",
        {
          method: "POST",
          body: JSON.stringify({
            email: email.trim(),
            password,
            ...(signup
              ? {
                  name: name.trim(),
                  phone: phone.trim(),
                  accountType: "owner",
                }
              : {}),
          }),
        },
      );
      const acceptance = api.acceptAccount(result);
      const current = api.captureSession();
      const user = await acceptance;
      if (!current()) return;
      setUser(user);
      setPassword("");
      setConfirmation("");
      router.replace(
        user.accountType === "admin"
          ? "/admin"
          : user.accountType === "owner"
            ? "/workspace"
            : "/home",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: 1,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: wide ? 32 : 16,
            paddingVertical: 24,
          }}
        >
          <View
            style={{
              width: "100%",
              maxWidth: wide ? (customerSignIn ? 920 : 880) : 460,
              flexDirection: wide ? "row" : "column",
              borderRadius: 22,
              overflow: "hidden",
              backgroundColor: colors.canvas,
              borderWidth: 1,
              borderColor: colors.line,
            }}
          >
            {customerSignIn ? (
              <View
                style={{
                  width: wide ? "46%" : "100%",
                  minHeight: wide ? 490 : 146,
                  justifyContent: "flex-end",
                  alignItems: "flex-start",
                  backgroundColor: colors.feature,
                  padding: wide ? 22 : 20,
                }}
              >
                <Image
                  source={require("../assets/studio/counter.jpg")}
                  style={{
                    position: "absolute",
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: 0,
                  }}
                  contentFit="cover"
                  contentPosition={
                    wide ? "center" : { left: "50%", top: "47%" }
                  }
                  accessible={false}
                />
                {!wide && (
                  <LinearGradient
                    colors={["#102b21ee", "#102b21a6", "#102b2114"]}
                    locations={[0, 0.42, 1]}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={{
                      position: "absolute",
                      top: 0,
                      right: 0,
                      bottom: 0,
                      left: 0,
                    }}
                    accessible={false}
                    pointerEvents="none"
                  />
                )}
                <View
                  style={
                    wide
                      ? {
                          backgroundColor: "rgba(17, 49, 36, 0.94)",
                          borderRadius: 12,
                          paddingHorizontal: 12,
                          paddingVertical: 9,
                          gap: 3,
                        }
                      : { gap: 5 }
                  }
                >
                  <View style={[s.row, { gap: 8 }]}>
                    <Brand variant="reversed" width={wide ? 27 : 34} />
                    <Text
                      style={[
                        s.cardTitle,
                        { color: colors.featureInk, fontSize: wide ? 23 : 29 },
                      ]}
                    >
                      PaPrint
                    </Text>
                  </View>
                  <Text style={[s.small, { color: colors.featureMuted }]}>
                    Naga City
                  </Text>
                </View>
              </View>
            ) : (
              wide && (
                <View style={{ width: "43%", backgroundColor: colors.canvas }}>
                  <StudioPrint
                    style={{ width: "100%", flex: 1, minHeight: 480 }}
                  />
                  <View
                    style={{
                      position: "absolute",
                      bottom: 18,
                      left: 18,
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 16,
                      backgroundColor: colors.feature,
                    }}
                  >
                    <Text style={[s.small, { color: colors.featureInk }]}>
                      Naga City
                    </Text>
                  </View>
                </View>
              )
            )}
            <View
              style={{
                flex: wide ? 1 : undefined,
                padding: wide ? 42 : 22,
                gap: 18,
                justifyContent: "center",
                backgroundColor: colors.surface,
              }}
            >
              <View style={{ gap: 8, marginBottom: 4 }}>
                {!customerSignIn && (
                  <View style={{ alignSelf: "flex-start", marginBottom: 12 }}>
                    <Brand variant="full" width={140} />
                  </View>
                )}
                <Text accessibilityRole="header" style={s.heading}>
                  {signup
                    ? "Register a shop"
                    : staff
                      ? "Shop and admin sign-in"
                      : "Sign in"}
                </Text>
                <Text style={[s.body, { color: colors.muted }]}>
                  {signup
                    ? "Create a shop owner account to start your application."
                    : staff
                      ? "Use your PaPrint email and password."
                      : "Your one stop app for seamless and hassle free printing!"}
                </Text>
              </View>
              {customerSignIn ? (
                <>
                  {!!error && (
                    <Text accessibilityRole="alert" style={s.error}>
                      {error}
                    </Text>
                  )}
                  <MotionButton
                    title="Continue with Google"
                    loading={busy}
                    onPress={() => void googleSignIn()}
                  />
                  <View
                    style={{
                      borderRadius: 12,
                      backgroundColor: colors.canvas,
                      borderWidth: 1,
                      borderColor: colors.line,
                      padding: 4,
                    }}
                  >
                    <SignInOption
                      label="Shop owner or admin sign-in"
                      onPress={() =>
                        router.push({
                          pathname: "/login",
                          params: { staff: "1" },
                        })
                      }
                    />
                    <View
                      style={{
                        height: 1,
                        marginHorizontal: 12,
                        backgroundColor: colors.line,
                      }}
                    />
                    <SignInOption
                      label="Register a shop"
                      onPress={() => router.push("/signup")}
                    />
                  </View>
                </>
              ) : (
                <>
                  {signup && (
                    <Field
                      label="Full name"
                      placeholder="Juan Dela Cruz"
                      value={name}
                      onChangeText={(value) => {
                        setName(value);
                        setError("");
                      }}
                      autoComplete="name"
                      maxLength={80}
                      editable={!busy}
                    />
                  )}
                  <Field
                    label="Email address"
                    placeholder="you@example.com"
                    value={email}
                    onChangeText={(value) => {
                      setEmail(value);
                      setError("");
                    }}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    autoComplete="email"
                    maxLength={254}
                    editable={!busy}
                  />
                  {signup && (
                    <Field
                      label="Mobile number"
                      placeholder="09123456789"
                      value={phone}
                      onChangeText={(value) => {
                        setPhone(value);
                        setError("");
                      }}
                      keyboardType="phone-pad"
                      autoComplete="tel"
                      maxLength={24}
                      editable={!busy}
                    />
                  )}
                  <View style={{ gap: 4 }}>
                    <Field
                      label="Password"
                      placeholder={
                        signup
                          ? "At least 10 characters"
                          : "Enter your password"
                      }
                      value={password}
                      onChangeText={(value) => {
                        setPassword(value);
                        setError("");
                      }}
                      accessory={
                        <PasswordEye
                          visible={show}
                          label="password"
                          onPress={() => setShow(!show)}
                        />
                      }
                      secureTextEntry={!show}
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete={
                        signup ? "new-password" : "current-password"
                      }
                      maxLength={128}
                      returnKeyType={signup ? "next" : "go"}
                      onSubmitEditing={
                        signup
                          ? () => confirmationInput.current?.focus()
                          : () => void submit()
                      }
                      editable={!busy}
                    />
                  </View>
                  {signup && (
                    <>
                      <View style={{ gap: 8 }}>
                        <Text style={s.small}>Password requirements</Text>
                        {passwordRequirements(password).map((rule) => (
                          <View
                            key={rule.label}
                            accessible
                            accessibilityRole="checkbox"
                            accessibilityLabel={rule.label}
                            accessibilityState={{
                              checked: rule.met,
                              disabled: true,
                            }}
                            aria-checked={rule.met}
                            style={[s.row, { gap: 8 }]}
                          >
                            <Text
                              accessible={false}
                              style={{
                                color: rule.met ? colors.success : colors.muted,
                              }}
                            >
                              {rule.met ? "☑" : "☐"}
                            </Text>
                            <Text
                              style={[
                                s.small,
                                rule.met && { color: colors.success },
                              ]}
                            >
                              {rule.label}
                            </Text>
                          </View>
                        ))}
                      </View>
                      <View style={{ gap: 4 }}>
                        <Field
                          label="Confirm password"
                          inputRef={confirmationInput}
                          placeholder="Re-enter your password"
                          value={confirmation}
                          onChangeText={(value) => {
                            setConfirmation(value);
                            setError("");
                          }}
                          accessory={
                            <PasswordEye
                              visible={showConfirmation}
                              label="confirm password"
                              onPress={() =>
                                setShowConfirmation(!showConfirmation)
                              }
                            />
                          }
                          secureTextEntry={!showConfirmation}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="new-password"
                          maxLength={128}
                          editable={!busy}
                          onSubmitEditing={() => void submit()}
                        />

                        {confirmation ? (
                          <Text
                            accessibilityLiveRegion="polite"
                            style={{
                              color:
                                password === confirmation
                                  ? colors.success
                                  : colors.error,
                              fontSize: 12,
                            }}
                          >
                            {password === confirmation
                              ? "Passwords match."
                              : "Passwords do not match."}
                          </Text>
                        ) : null}
                      </View>
                    </>
                  )}
                  {signup && (
                    <View>
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: agree }}
                        aria-checked={agree}
                        onPress={() => setAgree(!agree)}
                        style={[s.row, { minHeight: 44 }]}
                      >
                        <Text style={{ color: colors.primary, fontSize: 20 }}>
                          {agree ? "☑" : "☐"}
                        </Text>
                        <Text style={[s.small, { flex: 1 }]}>
                          I acknowledge how this preview uses my data.
                        </Text>
                      </Pressable>
                      <LinkText onPress={() => setPrivacy(!privacy)}>
                        Data & privacy notice
                      </LinkText>
                      {privacy && (
                        <Card>
                          <Text style={s.body}>
                            PaPrint saves your account details, settings, and
                            orders. Files are accessible to your account and the
                            assigned shop. Use sample documents when trying this
                            MVP.
                          </Text>
                        </Card>
                      )}
                    </View>
                  )}
                  {!!error && (
                    <Text
                      accessibilityRole="alert"
                      style={[s.error, { color: colors.error }]}
                    >
                      {error}
                    </Text>
                  )}
                  <MotionButton
                    title={signup ? "Create account" : "Log in"}
                    loading={busy}
                    onPress={() => void submit()}
                  />
                  <View
                    style={{
                      borderTopWidth: 1,
                      borderTopColor: colors.line,
                      paddingTop: 12,
                      gap: 2,
                    }}
                  >
                    {signup ? (
                      <SignInOption
                        label="Already registered? Log in"
                        onPress={() =>
                          router.replace({
                            pathname: "/login",
                            params: { staff: "1" },
                          })
                        }
                      />
                    ) : (
                      <>
                        <SignInOption
                          label="Register a shop"
                          onPress={() => router.push("/signup")}
                        />
                        <SignInOption
                          label="Back to customer sign-in"
                          onPress={() => router.replace("/login")}
                        />
                      </>
                    )}
                  </View>
                </>
              )}
              <Link
                href="https://paprint.vercel.app/privacy.html"
                style={[
                  s.link,
                  { alignSelf: "flex-start", paddingVertical: 8 },
                ]}
              >
                Privacy policy
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function CompleteCustomerProfile() {
  const s = useStyles();
  const app = useApp();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function save() {
    if (lock.current) return;
    if (!name.trim()) return setError("Enter your full name.");
    if (!validPhone(phone)) return setError(mobileNumberMessage);
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await app.updateProfile({ name: name.trim(), phone: phone.trim() });
      router.replace("/home");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your profile.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: 22,
            flexGrow: 1,
            justifyContent: "center",
          }}
        >
          <View
            style={{
              width: "100%",
              maxWidth: 440,
              alignSelf: "center",
              gap: 16,
            }}
          >
            <Brand variant="full" width={156} />
            <Text style={s.heading} accessibilityRole="header">
              Finish your profile
            </Text>
            <Text style={s.body}>Signed in as {app.user?.email}</Text>
            <Field
              label="Full name"
              value={name}
              onChangeText={setName}
              autoComplete="name"
              maxLength={80}
              editable={!busy}
            />
            <Field
              label="Mobile number"
              value={phone}
              onChangeText={setPhone}
              autoComplete="tel"
              keyboardType="phone-pad"
              maxLength={24}
              editable={!busy}
            />
            {!!error && (
              <Text accessibilityRole="alert" style={s.error}>
                {error}
              </Text>
            )}
            <MotionButton
              title="Save profile"
              loading={busy}
              onPress={() => void save()}
            />
            <LinkText onPress={() => void app.signOut().catch(() => {})}>
              Use another Google account
            </LinkText>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
export function AccountLoading() {
  const s = useStyles();
  const quiet = useQuietMotion();
  return (
    <SafeAreaView
      style={[
        s.safe,
        { justifyContent: "center", alignItems: "center", gap: 20 },
      ]}
    >
      <Brand variant="full" width={240} />

      <Animated.View
        accessibilityRole="progressbar"
        accessibilityLabel="Getting things ready"
        style={
          quiet
            ? undefined
            : {
                animationName: {
                  "0%": { opacity: 0.35 },
                  "50%": { opacity: 1 },
                  "100%": { opacity: 0.35 },
                },
                animationDuration: 1200,
                animationIterationCount: "infinite",
                animationTimingFunction: "linear",
              }
        }
      >
        <Art name="dots" width={64} height={16} />
      </Animated.View>
      <Text style={s.small}>Getting things ready…</Text>
    </SafeAreaView>
  );
}
