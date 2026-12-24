# A password is reset by a mailed link, and ends every token at once

An account that forgot its password asks for a link by email, and sets a new one on a page this service answers itself. The links are `@nestjs/authentication`'s: random, stored hashed, used once, good for an hour, and dead once the password or the address changes. A new password, however it is set, ends every refresh token and every access token of the account.

## Considered options

- **Links of our own**: the parts that go wrong (timing that tells who has an account, a link used twice, a link outliving a change) are the package's to get right, and its contract suite checks our store.
- **A link to a frontend**: there is none yet. A plain page works today; a client of its own can still post to `POST /auth/reset-password`.
- **Leaving access tokens to expire** (15 minutes): people reset a password because someone else may have it, and that is time enough to alter the tree. The account is read on every request anyway, so comparing one more column costs nothing.
- **Comparing a token's `iat` with the time of the change**: `iat` counts whole seconds, so a sign-in right after the change would be refused, or a token from just before it let through. The token names the password it was issued under instead.
- **Answering success when mail is not configured**: the owner would wait for a mail that never comes. A 503 is the same for every address, so it tells nothing about any.

## Consequences

- Asking answers the same for every address, at once. An account has at most three working links at a time, each for an hour, whoever asks; past that nothing is sent, and the answer does not say so. Links a new password has killed leave that room free, so an owner who changes the password and forgets it again still gets one; but all of an hour's links, dead ones included, stop at six. Anyone can register a stranger's address and change that account's password at will, and would otherwise mail the stranger without end.
- The mail does not greet by name. Anyone may register a stranger's address under a name of their choosing, and would have it delivered to them.
- A reset and an ordinary password change at the very same moment: the last write wins. The package checks the link against the old password before it hands over the new one, and does not say which password it checked. Both were made by someone who proved the account.
- An account whose owner has lost the mailbox cannot be reset this way: whoever runs the server sets a password with `npm run password:reset`. No admin can over HTTP, or any admin could take any account over unseen.
- Every change is told to the account by mail, without a link: a mail about a password that asks to be clicked is what a phishing mail looks like. An ordinary change of a pending account is not, since its address may be a stranger's.
