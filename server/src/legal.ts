// Public privacy and terms pages. Platforms such as Meta and TikTok ask for both
// before they let an app post, and they must open without signing in.
const CONTACT = 'https://github.com/rexaurum/margin/issues';
const UPDATED = '2 January 2027';

const shell = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${title} · Margin</title><style>body{margin:0;font:17px/1.6 system-ui,sans-serif;background:#FAF8F3;color:#25241F}main{max-width:680px;margin:0 auto;padding:40px 20px 64px}h1{font:500 32px/1.2 Georgia,serif;margin:0 0 4px}h2{font-size:19px;margin:32px 0 6px}p,ul{margin:0 0 12px}li{margin:4px 0}a{color:#354BD2}.muted{color:#6b675d}nav{margin-top:40px;display:flex;gap:20px}@media(prefers-color-scheme:dark){body{background:#1B1A17;color:#ECE8DF}a{color:#98A6FF}.muted{color:#a8a294}}</style></head><body><main>${body}<nav><a href="/">Margin</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></main></body></html>`;

export const privacyPage = shell('Privacy policy', `<h1>Privacy policy</h1><p class="muted">Updated ${UPDATED}</p>
<p>Margin is a personal notes, tasks and social posting app. One person runs this copy of it, mainly for their own use. It has no ads and no tracking, and it never sells data.</p>
<h2>What Margin keeps</h2><ul>
<li><strong>Your Margin account:</strong> your email address, a scrambled form of your password, your time zone, and the name of each browser you sign in with.</li>
<li><strong>What you write:</strong> tasks, notes, posts, and the pictures and videos you add for posts.</li>
<li><strong>Calendars and reminders,</strong> if you turn them on: your private calendar links, a copy of their events, and the address your browser gives for notifications.</li>
<li><strong>Social accounts you connect</strong> (such as Facebook, Instagram, Threads, YouTube and TikTok): the account’s name, picture, ID and follower count, the access the platform grants, and the text, links and public numbers of your own recent posts.</li>
<li><strong>Research, if you use it:</strong> your channels’ descriptions, your ideas and reports, public trends and headlines, and for the creators you choose to watch or bring in, their public name, picture, follower count and recent posts with public figures.</li></ul>
<p>Margin never sees your password for those platforms when you sign in on their own page. Access is stored encrypted.</p>
<h2>What it’s used for</h2>
<p>Only to run the features you use: saving your work, sending the posts you schedule, and showing you how they did. Data from a platform is not used for advertising or to build profiles of anyone.</p>
<h2>Who else receives it</h2><ul>
<li>The platforms you choose, when you publish a post.</li>
<li>The company that hosts this server, Fly.io, which stores the data.</li>
<li>Your browser’s notification service, for reminders, in encrypted form.</li>
<li>An AI assistant, only if you connect one to your Margin account or turn on writing help. It receives what it needs to answer you, never your platform access.</li></ul>
<h2>YouTube, Google Drive and Google</h2>
<p>If you choose videos from Google Drive, Margin can open only the files you choose. It keeps their name, size, length, a small preview picture and your Google account’s email address. It copies a video to this server only while sending your post, then removes the copy. It never changes or deletes anything in your Drive.</p>
<p>Margin uses YouTube API Services to upload your videos and read your channel’s public numbers. If you use Research, it also reads public videos and channels that you search for or choose to watch. Those are shown as YouTube gives them, and figures about other people’s channels are deleted or refreshed within 30 days. The <a href="https://policies.google.com/privacy">Google Privacy Policy</a> applies to what Google handles. Margin’s use of information received from Google APIs follows the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including its Limited Use requirements. You can end Margin’s access at any time in your <a href="https://myaccount.google.com/connections">Google account</a>, which covers YouTube and Google Drive together.</p>
<h2 id="delete">How long it’s kept, and deleting it</h2><ul>
<li><strong>A social account:</strong> in Margin, open Social Studio → Accounts, choose the account’s menu, then Disconnect. Its access and its numbers are deleted straight away. Posts you wrote in Margin stay, with a note of where they went, until you delete them. You can also remove Margin in the platform’s own settings.</li>
<li><strong>Google Drive:</strong> choose Disconnect in the same place. Margin forgets its access straight away, and your files stay in your Drive.</li>
<li><strong>Pictures and videos for posts:</strong> removed about a day after every account confirms the post, or about two weeks after if one doesn’t. Files never used in a post go after about a week. You can choose to keep any of them.</li>
<li><strong>Tasks and notes:</strong> deleting one moves it to Trash, where it can be restored. Ask below to have them erased for good.</li>
<li><strong>Research:</strong> a creator and their posts are deleted when you stop watching them. Trends, headlines and alerts clear out by themselves, and how long they stay is a setting. Deleting a channel there deletes its ideas and reports.</li>
<li><strong>Activity log for social posts:</strong> up to 120 days.</li>
<li><strong>Everything else:</strong> kept until you delete it or ask for it to be deleted.</li>
<li><strong>Backups:</strong> deleted data can stay in the server’s backups until newer ones replace them, usually about two weeks.</li></ul>
<p>To have your whole account and its data deleted, <a href="${CONTACT}">open a request here</a>. That page is public, so say only that you’d like your data deleted and leave out private details.</p>
<h2>Cookies</h2>
<p>Margin keeps your sign-in and an offline copy of your work in your browser. It sets one short-lived cookie while you connect a social account, to keep that step secure.</p>
<h2>Contact</h2><p>Questions or requests: <a href="${CONTACT}">github.com/rexaurum/margin/issues</a>. Changes to this policy appear on this page.</p>`);

export const termsPage = shell('Terms of service', `<h1>Terms of service</h1><p class="muted">Updated ${UPDATED}</p>
<p>These terms cover this copy of Margin, a free personal notes, tasks and social posting app. By using it, you agree to them.</p>
<h2>Your account</h2><p>New accounts may be closed or by invitation. Keep your password and any assistant connection address private. You’re responsible for what’s done with your account.</p>
<h2>Your content</h2><p>What you write and upload stays yours. You let Margin store it and send it to the platforms you choose, only to run the service for you. Post only what you have the right to share.</p>
<h2>Posting to other platforms</h2><p>When you connect an account, that platform’s own terms and rules also apply. That includes the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>, <a href="https://www.facebook.com/terms.php">Meta’s terms</a> and <a href="https://www.tiktok.com/legal/terms-of-service">TikTok’s terms</a>. Connect only accounts you own or are allowed to manage. Don’t use Margin for spam, deception, or anything illegal or harmful.</p>
<h2>No guarantee</h2><p>Margin is free and provided as it is. It may be unavailable, change or stop, and a platform may refuse or delay a post. Keep your own copies of anything important. As far as the law allows, the person running it isn’t liable for losses from using it. Nothing here removes rights you have under consumer law.</p>
<h2>Ending</h2><p>You can stop using Margin at any time and ask for your data to be deleted, as the <a href="/privacy#delete">privacy policy</a> explains. Accounts that break these terms may be closed.</p>
<h2>Contact</h2><p><a href="${CONTACT}">github.com/rexaurum/margin/issues</a></p>`);
