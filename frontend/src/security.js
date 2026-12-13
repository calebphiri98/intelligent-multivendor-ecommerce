export function passwordChangeBody(currentPassword, newPassword, confirmation) {
  const bytes = (value) => new TextEncoder().encode(value).length;
  if (
    typeof currentPassword !== "string" ||
    !currentPassword ||
    bytes(currentPassword) > 256
  )
    throw new Error("Enter your current password.");
  if (
    typeof newPassword !== "string" ||
    newPassword.length < 12 ||
    bytes(newPassword) > 256
  )
    throw new Error(
      "Use at least 12 characters and no more than 256 UTF-8 bytes.",
    );
  if (newPassword !== confirmation) throw new Error("Passwords do not match.");
  if (currentPassword === newPassword)
    throw new Error("Choose a different password.");
  return { currentPassword, newPassword };
}
export function passwordChangeError(error) {
  if (error.status === 401)
    return "Current password is incorrect or your session has expired.";
  if (error.status === 429) return "Too many attempts. Please try again later.";
  if (error.status === 0)
    return "Could not confirm the password change. Check your connection before trying again.";
  return "Could not change your password. Please try again.";
}
