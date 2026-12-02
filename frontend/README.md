# LitBazaar — LitVM NFT Marketplace

Fresh React + Vite dApp frontend for the deployed LitVerse contracts on LiteForge testnet.

## Run locally

```powershell
cd frontend
npm.cmd install
Copy-Item .env.example .env
npm.cmd run dev
```

## Vercel

- Root Directory: `frontend`
- Framework: Vite
- Build Command: `npm run build`
- Output Directory: `dist`

Configure the variables in `.env.example` in the Vercel project. Never put a wallet private key in frontend environment variables.

## Chain and deployed proxy addresses

- LiteForge testnet, chain ID `4441`, native currency `zkLTC`
- NFT proxy: `0xbf076fe848CE7Bf9864Ccf33Ae1A7EBb7ef697b6`
- Marketplace proxy: `0x9914F5f46dd37Bf5F5a54b2B1eB7618c4897D3c4`
- Auction proxy: `0x074CD851A0C05A4B8bbfBAC790bA5ca3E77725C2`
- Collection Factory proxy: `0x8c0CDdFF0154042a3A9E16f68Ac71C46cD2DA1ea`

## Contract-matched flows

- Reads collections from the factory and NFT ownership/metadata from ERC-721 contracts.
- Reads active marketplace records from `nextListingId()` and `listings(id)`; a confirmed sale disappears when the on-chain `active` flag becomes false.
- Lists an NFT with a single `safeTransferFrom(owner, marketplace, tokenId, abi.encode(price))` transaction. No separate `setApprovalForAll` transaction is needed for this receiver-based flow.
- Creates auctions with one `safeTransferFrom(owner, auction, tokenId, abi.encode(reservePrice, duration))` transaction.
- Supports bidding, finalizing, claiming, cancellation and auction proceeds withdrawal.
- Creates a collection with the factory's `createCollectionWithSaleEnd`, then mints, sets token URI and reveals using the deployed NFT contract's actual functions.
- Activity is decoded from deployed contract events returned by the LiteForge Explorer. If event history is unavailable, the app does not fabricate activity.

NFT artwork and metadata uploads use the configured Supabase Storage bucket `nft-media` and wallet sign-in. Configure the Supabase URL and publishable key in Vercel. The frontend does not contain any private keys.

## Important

The contracts are not redeployed or modified by this frontend change. Verify the configured proxy addresses against the current LiteForge deployment before production use.
