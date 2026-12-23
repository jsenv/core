<!-- TITLE: Dev on a phone -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../dev/dev.md">&lt; Dev</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Dev on a phone
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../build/build.md">&gt; Build</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

This page explains how to try source files on a real phone: reach the [dev server](../dev/dev.md) from it, read its logs from your computer, and use https.

<!-- PLACEHOLDER_START:TOC_INLINE -->

# Table of contents

<ol>
  <li>
    <a href="#reaching-the-dev-server">
      Reaching the dev server
    </a>
  </li>
  <li>
    <a href="#reading-the-logs-of-the-phone">
      Reading the logs of the phone
    </a>
  </li>
  <li>
    <a href="#trusting-the-certificate">
      Trusting the certificate
    </a>
  </li>
</ol>

<!-- PLACEHOLDER_END -->

# Reaching the dev server

The phone must be on the same network, and the dev server must accept connections from it with `acceptAnyIp`:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  acceptAnyIp: true,
});
```

Open on the phone the url containing an ip, displayed in the terminal:

```console
- http://192.168.1.12:3456
```

Saving a file reloads the page on the phone as it does on the computer.

# Reading the logs of the phone

Open `http://localhost:3456/.internal/clients` on the computer. This page lists the browsers connected to the dev server. Select the phone to follow its console and what happens on it: clicks, requests, navigations. The page can also reload the phone or send it to another url.

There is nothing to install on the phone, and nothing to add to the source files.

# Trusting the certificate

What needs a secure context (service worker, push, install, clipboard, camera) must be tried on a real device, and clicking through a certificate warning is not enough: Chrome, for one, refuses to register a service worker on an origin whose certificate error was bypassed. The phone has to trust the authority that signed the certificate.

Give that authority to the dev server with `rootCertificate`, and let the phone reach the server with `acceptAnyIp`:

```js
import { startDevServer } from "@jsenv/core";
import { requestCertificate } from "@jsenv/https-local";

const { certificate, privateKey, rootCertificate } = requestCertificate();
await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  https: { certificate, privateKey, rootCertificate },
  acceptAnyIp: true,
});
```

The terminal then shows the page to open on the phone:

```console
- https://192.168.1.12:3456
  trust it on a phone: http://192.168.1.12:3456/.internal/https/
  root certificate SHA-256: 71:21:01:96:5C:52:9D:58:EA:36:AA:6B:C1:E0:EB:86:...
```

That page:

- offers the root certificate for download;
- gives the steps for Android, iOS and computers, those of the device first. On iOS the one everyone misses is the last: installing the profile is not enough, full trust must be turned on in Settings › General › About › Certificate Trust Settings;
- tells whether the device trusts the dev server yet, and checks again when coming back from the settings;
- links to the dev server over https, at the address the phone used.

The page is served over plain http. It is the one page that must load before the certificate is trusted: over https it would show the very warning it is there to remove. Everything else stays redirected to https.

**What the device trusts.** Anything signed by the authority's private key. That key never leaves the machine, only the certificate is served: it is the trade-off `init` already made on the machine. The page tells how to remove the certificate from the device.

**Check the fingerprint.** The page travels over http, so someone on the network could swap the file. Once installed, the SHA-256 fingerprint shown by the phone must match the one printed in the terminal, not the one on the page, which travels with the file. Android shows it in Settings › Encryption & credentials › Trusted credentials › User; iOS in Settings › General › VPN & Device Management, on the profile.

**How the page checks.** Once a certificate warning is clicked through, the browser shows the dev server's pages and answers its requests, so neither proves the certificate is trusted. The page served over http only tells that the device reaches the dev server over https, then moves itself there. Over https it registers a service worker, removed at once: Chrome refuses one on an origin whose warning was clicked through. A browser without service workers gets no verdict, the padlock of its address bar has it.

**Without `acceptAnyIp`** the page is not served: a dev server listening on localhost only has no phone to serve.

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../dev/dev.md">&lt; Dev</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Dev on a phone
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../build/build.md">&gt; Build</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
