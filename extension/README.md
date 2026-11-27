# JobFlow browser extension

1. Extract the extension ZIP. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge. Turn on **Developer mode**, choose **Load unpacked**, and select the folder containing `manifest.json`.
2. In JobFlow, sign in and open **Account → Browser extension → Generate key**. Copy the key into the extension popup and connect it to the matching JobFlow URL.
3. Turn on **Auto-save confirmed applications**, grant access to the supported job sites, and reload any open posting tabs.

Automatic capture watches the hosted Greenhouse, Lever, and Ashby boards. It identifies a posting in the current tab and looks for a matching success message after submission. English confirmation messages and supported posting formats are required. Custom company pages, other sites, and different confirmation wording may need manual capture. Use **Save this application** in the popup and check the role, company, and URL.

The extension sends posting information and marks it **Applied** in your account. It leaves existing later stages in place and updates a matching Saved entry instead of duplicating it. It does not read form fields, upload resumes, or submit applications. The browser keeps pending saves locally when JobFlow is temporarily unavailable. Disconnecting the browser clears that queue. You can revoke its key from JobFlow at any time.
