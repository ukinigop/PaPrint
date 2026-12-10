export const passwordRequirements = (password: string) => [
  { label: "At least 10 characters", met: password.length >= 10 },
  {
    label: "128 characters or fewer",
    met: password.length > 0 && password.length <= 128,
  },
];

export const mobileNumberMessage =
  "Enter a valid Philippine mobile number, like 09171234567.";
export const validPhone = (value: string) =>
  /^(?:0|\+?63)[89]\d{9}$/.test(value.trim().replace(/[ ().-]/g, ""));

export const validEmail = (value: string) =>
  /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value.trim());

export function signupValidation(
  phone: string,
  password: string,
  confirmation: string,
) {
  if (!validPhone(phone)) return mobileNumberMessage;
  if (!passwordRequirements(password).every((rule) => rule.met))
    return "Use a password of 10–128 characters.";
  if (!confirmation) return "Please confirm your password.";
  if (password !== confirmation) return "Passwords do not match.";
  return "";
}
