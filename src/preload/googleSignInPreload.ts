import { requestGoogleSignInCompatFromHost } from './googleSignInCompat'

// Minimal preload for the hidden window.open popup windows (form-POST /
// about:blank OAuth flows). It exposes nothing to the page; it only brings
// Google sign-in pages' navigator.userAgentData in line with the header
// rewrite so popup flows do not present a Chromium-only brand list.
requestGoogleSignInCompatFromHost()
