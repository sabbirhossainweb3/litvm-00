import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AbiCoder, BrowserProvider, Contract, JsonRpcProvider, formatEther, parseEther
} from "ethers";
import {
  Activity, ArrowDownUp, ArrowLeft, ArrowUpRight, Check, ChevronDown, Clock3,
  Copy, ExternalLink, Filter, Gavel, Grid2X2, ImagePlus, LoaderCircle, Menu,
  Plus, RefreshCw, Search, ShoppingBag, Sparkles, UserRound, Wallet, X
} from "lucide-react";
import { supabase } from "./lib/supabase.js";
import "./style.css";

const CHAIN_ID = 4441n;
const RPC = import.meta.env.VITE_LITFORGE_RPC_URL || "https://rpc.testnet.liteforge.zeeve.net/";
const EXPLORER = (import.meta.env.VITE_LITFORGE_EXPLORER || "https://explorer.testnet.liteforge.zeeve.net").replace(/\/$/, "");
const ADDR = {
  nft: import.meta.env.VITE_LITVERSE_NFT_ADDRESS || "0xbf076fe848CE7Bf9864Ccf33Ae1A7EBb7ef697b6",
  market: import.meta.env.VITE_LITVERSE_MARKETPLACE_ADDRESS || "0x9914F5f46dd37Bf5F5a54b2B1eB7618c4897D3c4",
  auction: import.meta.env.VITE_LITVERSE_AUCTION_ADDRESS || "0x074CD851A0C05A4B8bbfBAC790bA5ca3E77725C2",
  factory: import.meta.env.VITE_LITVERSE_FACTORY_ADDRESS || "0x8c0CDdFF0154042a3A9E16f68Ac71C46cD2DA1ea"
};
const NFT_ABI = [
  "function name() view returns(string)", "function symbol() view returns(string)",
  "function owner() view returns(address)", "function maxSupply() view returns(uint256)",
  "function mintPrice() view returns(uint256)", "function walletLimit() view returns(uint256)",
  "function saleStartTime() view returns(uint256)", "function saleEndTime() view returns(uint256)",
  "function totalMinted() view returns(uint256)", "function revealed() view returns(bool)",
  "function paused() view returns(bool)", "function pause()", "function unpause()", "function walletMinted(address) view returns(uint256)",
  "function publicMint(uint256) payable", "function setTokenURI(uint256,string)",
  "function setReveal(bool)", "function tokenURI(uint256) view returns(string)",
  "function collectionMetadataURI() view returns(string)", "function ownerOf(uint256) view returns(address)",
  "function safeTransferFrom(address,address,uint256,bytes)",
  "event NFTMinted(address indexed to,uint256 indexed tokenId)",
  "event SaleConfigured(uint256 price,uint256 startTime,uint256 walletLimit)",
  "event RevealUpdated(bool revealed)",
  "event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)"
];
const MARKET_ABI = [
  "function nextListingId() view returns(uint256)",
  "function listings(uint256) view returns(address,uint256,address,uint256,bool)",
  "function buyNFT(uint256) payable", "function cancelListing(uint256)",
  "function paused() view returns(bool)",
  "event NFTListed(uint256 indexed listingId,address indexed nftContract,uint256 indexed tokenId,address seller,uint256 price)",
  "event NFTSold(uint256 indexed listingId,address buyer,address seller,uint256 price)",
  "event ListingCancelled(uint256 indexed listingId)",
  "event CollectionFactoryUpdated(address indexed factory)",
  "event CollectionApprovalUpdated(address indexed collection,bool approved)",
  "event PlatformFeeUpdated(uint256 newFee)",
  "event FeeRecipientUpdated(address newRecipient)"
];
const AUCTION_ABI = [
  "function nextAuctionId() view returns(uint256)",
  "function auctions(uint256) view returns(address,uint256,address,uint256,uint256,address,uint256,bool,bool)",
  "function placeBid(uint256) payable", "function finalizeAuction(uint256)",
  "function claimNFT(uint256)", "function cancelAuction(uint256)",
  "function pendingWithdrawals(address) view returns(uint256)", "function withdraw()",
  "function paused() view returns(bool)",
  "event AuctionCreated(uint256 indexed auctionId,address indexed nftContract,uint256 indexed tokenId,address seller,uint256 reservePrice,uint256 endTime)",
  "event BidPlaced(uint256 indexed auctionId,address indexed bidder,uint256 amount)",
  "event AuctionFinalized(uint256 indexed auctionId,address winner,uint256 winningBid)",
  "event NFTClaimed(uint256 indexed auctionId,address winner)",
  "event AuctionCancelled(uint256 indexed auctionId)",
  "event CollectionFactoryUpdated(address indexed factory)",
  "event CollectionApprovalUpdated(address indexed collection,bool approved)",
  "event Withdrawal(address indexed account,uint256 amount)"
];
const FACTORY_ABI = [
  "function collectionCount() view returns(uint256)",
  "function collections(uint256) view returns(address,address,string,string,uint256)",
  "function createCollectionWithSaleEnd((string name,string symbol,uint256 maxSupply,uint256 mintPrice,uint256 walletLimit,uint256 saleStartTime,uint256 saleEndTime,string metadataURI,string hiddenMetadataURI) config) returns(address)",
  "event CollectionCreated(uint256 indexed collectionId,address indexed collectionAddress,address indexed creator,string name,string symbol)",
  "event NFTImplementationUpdated(address newImplementation)"
];
const rpc = new JsonRpcProvider(RPC, { chainId: 4441, name: "LiteForge" });
const coder = AbiCoder.defaultAbiCoder();
const fmt = (v) => { try { return Number(formatEther(v)).toLocaleString(undefined,{maximumFractionDigits:4}); } catch { return "—"; } };
const short = (v) => v ? v.slice(0,6)+"…"+v.slice(-4) : "—";
const ipfs = (uri) => {
  const s = String(uri || "").trim();
  if (s.startsWith("ipfs://")) return s.slice(7).replace(/^ipfs\//,"");
  return s;
};
const gateway = (uri) => {
  const s = String(uri || "").trim();
  if (!s) return "";
  if (s.startsWith("ipfs://")) return "https://dweb.link/ipfs/"+ipfs(s);
  if (s.startsWith("ar://")) return "https://arweave.net/"+s.slice(5);
  return s;
};
// Reuse metadata across cards and refreshes. Keep in-flight requests too,
// so the same IPFS URL is never downloaded twice at the same time.
const metadataCache = new Map();
async function metadata(uri) {
  const url = gateway(uri);
  if (!url) return null;
  const cached = metadataCache.get(url);
  if (cached && Date.now() - cached.time < 5 * 60 * 1000) return cached.promise;
  const promise = (async () => {
    try {
      const response = await fetch(url, { cache:"force-cache" });
      if (!response.ok) return null;
      const value = await response.json();
      return value && typeof value === "object" ? value : null;
    } catch { return null; }
  })();
  metadataCache.set(url, { time:Date.now(), promise });
  const value = await promise;
  if (!value) metadataCache.delete(url);
  return value;
}
// Cache the Explorer history once per contract address. Blockscout's
// address-logs endpoint does not accept a topic query parameter; filter topics
// locally after retrieving the paginated address history.
const explorerAddressLogs = new Map();
const rpcAddressLogs = new Map();
const rpcAddressLogPromises = new Map();
async function readRpcAddressLogs(address, lookbackBlocks = 10000) {
  const key = address.toLowerCase();
  const latest = await rpc.getBlockNumber();
  const wantedFrom = Math.max(0, latest - lookbackBlocks);
  const cached = rpcAddressLogs.get(key);
  if (cached && cached.fromBlock <= wantedFrom && cached.toBlock >= latest) return cached.rows;
  if (rpcAddressLogPromises.has(key)) return rpcAddressLogPromises.get(key);
  const promise = (async () => {
    const from = cached && cached.toBlock >= wantedFrom ? cached.toBlock + 1 : wantedFrom;
    const rows = cached && cached.fromBlock <= wantedFrom
      ? cached.rows.filter(row => Number(row.blockNumber) >= wantedFrom)
      : [];
    for (let start = from; start <= latest; start += 1000) {
      const end = Math.min(latest, start + 999);
      let logs;
      try { logs = await rpc.getLogs({ address, fromBlock:start, toBlock:end }); }
      catch {
        logs = [];
        for (let retryStart=start; retryStart<=end; retryStart+=200) {
          const retryEnd=Math.min(end,retryStart+199);
          logs.push(...await rpc.getLogs({address,fromBlock:retryStart,toBlock:retryEnd}));
        }
      }
      rows.push(...logs);
    }
    const dedup=new Map();
    for(const log of rows) {
      const id=String(log.transactionHash||"").toLowerCase()+":"+Number(log.index??log.logIndex??0);
      if(log.transactionHash) dedup.set(id,log);
    }
    const result=[...dedup.values()];
    rpcAddressLogs.set(key,{fromBlock:wantedFrom,toBlock:latest,rows:result,time:Date.now()});
    return result;
  })();
  rpcAddressLogPromises.set(key,promise);
  try { return await promise; } finally { rpcAddressLogPromises.delete(key); }
}
let bidPlacedRpcCache = {fromBlock:null,toBlock:null,rows:[]};
let bidPlacedRpcPromise = null;
async function readHistoricalBidLogs(iface, lookbackBlocks = 250000) {
  const topic = iface.getEvent("BidPlaced").topicHash;
  const latest = await rpc.getBlockNumber();
  const wantedFrom = Math.max(0,latest-lookbackBlocks);
  if (bidPlacedRpcCache.fromBlock !== null &&
      bidPlacedRpcCache.fromBlock <= wantedFrom &&
      bidPlacedRpcCache.toBlock >= latest) return bidPlacedRpcCache.rows;
  if (bidPlacedRpcPromise) return bidPlacedRpcPromise;
  bidPlacedRpcPromise = (async()=>{
    const from = bidPlacedRpcCache.fromBlock === null
      ? wantedFrom
      : Math.max(wantedFrom,bidPlacedRpcCache.toBlock+1);
    let rows = [...bidPlacedRpcCache.rows].filter(row=>row.block>=wantedFrom);
    const chunkSize = 10000;
    for (let start=from; start<=latest; start+=chunkSize) {
      const end=Math.min(latest,start+chunkSize-1);
      let logs;
      try {
        logs=await rpc.getLogs({address:ADDR.auction,topics:[topic],fromBlock:start,toBlock:end});
      } catch (firstError) {
        logs=[];
        for(let retryStart=start;retryStart<=end;retryStart+=2000) {
          const retryEnd=Math.min(end,retryStart+1999);
          const part=await rpc.getLogs({address:ADDR.auction,topics:[topic],fromBlock:retryStart,toBlock:retryEnd});
          logs.push(...part);
        }
      }
      for(const log of logs) {
        try {
          const parsed=iface.parseLog({topics:log.topics,data:log.data});
          if(parsed) rows.push({parsed,tx:log.transactionHash,block:Number(log.blockNumber),logIndex:Number(log.index ?? log.logIndex ?? 0)});
        } catch(error) { console.warn("Could not decode historical BidPlaced log",error); }
      }
    }
    const dedup=new Map();
    for(const row of rows) if(row.tx) dedup.set(String(row.tx).toLowerCase()+":"+row.logIndex,row);
    bidPlacedRpcCache={fromBlock:wantedFrom,toBlock:latest,rows:[...dedup.values()]};
    return bidPlacedRpcCache.rows;
  })();
  try { return await bidPlacedRpcPromise; }
  finally { bidPlacedRpcPromise=null; }
}
async function readLogs(address, iface, eventName, lookbackBlocks = 10000) {
  const topic = iface.getEvent(eventName).topicHash.toLowerCase();
  const key = address.toLowerCase();
  let explorerError = null;
  let indexed = [];
  try {
    let cached = explorerAddressLogs.get(key);
    if (!cached || Date.now() - cached.time > 30000) {
      const promise = (async () => {
        const all = [];
        let cursor = null;
        for (let page=0; page<2; page++) {
          const params = new URLSearchParams();
          if (cursor) for (const [name,value] of Object.entries(cursor)) params.set(name,String(value));
          const suffix = params.size ? "?"+params.toString() : "";
          const response = await fetch(EXPLORER+"/api/v2/addresses/"+address+"/logs"+suffix, {
            headers:{Accept:"application/json"}, cache:"no-store"
          });
          if (!response.ok) throw new Error("Explorer address logs returned HTTP "+response.status);
          const data = await response.json();
          all.push(...(data.items || []));
          cursor = data.next_page_params || null;
          if (!cursor || !(data.items || []).length) break;
        }
        return all;
      })();
      cached = {time:Date.now(),promise};
      explorerAddressLogs.set(key,cached);
      try { cached.rows = await promise; }
      catch (error) { explorerAddressLogs.delete(key); throw error; }
    } else if (!cached.rows) {
      cached.rows = await cached.promise;
    }
    indexed = (cached.rows || []).filter(item =>
      String(item.topics?.[0] || "").toLowerCase() === topic
    ).flatMap(item => {
      try {
        const parsed = iface.parseLog({topics:item.topics,data:item.data || "0x"});
        return parsed ? [{parsed,tx:item.transaction_hash,block:Number(item.block_number),logIndex:Number(item.index ?? item.log_index ?? 0)}] : [];
      } catch (error) {
        console.warn("Could not decode Explorer",eventName,"log",error);
        return [];
      }
    });
  } catch (error) {
    explorerError = error;
    console.warn("Explorer history unavailable for",address,eventName,error);
  }

  // Use one shared chunked RPC scan per contract when Explorer is empty or
  // unavailable. This fallback also covers event types that previously had no
  // RPC fallback, while reusing the same address logs across event filters.
  let rpcRows = [];
  let rpcError = null;
  if (!indexed.length || explorerError || eventName === "BidPlaced") {
    try {
      const logs = await readRpcAddressLogs(address, Math.min(lookbackBlocks,2000));
      rpcRows = logs.filter(log =>
        String(log.topics?.[0] || "").toLowerCase() === topic
      ).map(log => {
        try {
          const parsed = iface.parseLog({topics:log.topics,data:log.data});
          return parsed ? {parsed,tx:log.transactionHash,block:Number(log.blockNumber),logIndex:Number(log.index ?? log.logIndex ?? 0)} : null;
        } catch { return null; }
      }).filter(Boolean);
    } catch (error) {
      rpcError = error;
      console.warn("Chunked RPC activity fallback unavailable for",address,eventName,error);
    }
  }
  const merged = new Map();
  for (const row of [...indexed,...rpcRows]) {
    const id = String(row.tx || "").toLowerCase()+":"+row.logIndex;
    if (row.tx && !merged.has(id)) merged.set(id,row);
  }
  if (merged.size || !explorerError) return [...merged.values()];
  if (rpcError) throw new Error("Explorer and RPC unavailable ("+(rpcError.shortMessage || rpcError.message)+")");
  return [];
}
function App() {
  const [page,setPage] = useState("Discover");
  const [account,setAccount] = useState("");
  const [wallet,setWallet] = useState(null);
  const [collections,setCollections] = useState([]);
  const [nfts,setNfts] = useState([]);
  const [listings,setListings] = useState([]);
  const [auctions,setAuctions] = useState([]);
  const [events,setEvents] = useState([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState("");
  const [error,setError] = useState("");
  const [toast,setToast] = useState("");
  const [search,setSearch] = useState("");
  const [collectionFilter,setCollectionFilter] = useState("all");
  const [selectedCollection,setSelectedCollection] = useState("");
  const [sort,setSort] = useState("newest");
  const [modal,setModal] = useState("");
  const [chosen,setChosen] = useState(null);
  const [listToken,setListToken] = useState("");
  const [listPrice,setListPrice] = useState("");
  const [auctionToken,setAuctionToken] = useState("");
  const [reserve,setReserve] = useState("");
  const [mintQuantity,setMintQuantity] = useState("1");
  const [duration,setDuration] = useState("86400");
  const [bidInputs,setBidInputs] = useState({});
  const [createName,setCreateName] = useState("");
  const [createDescription,setCreateDescription] = useState("");
  const [createPrice,setCreatePrice] = useState("0.01");
  const [createSupply,setCreateSupply] = useState("100");
  const [createLimit,setCreateLimit] = useState("5");
  const [startAt,setStartAt] = useState(()=>new Date(Date.now()+60000).toISOString().slice(0,16));
  const [endAt,setEndAt] = useState(()=>new Date(Date.now()+7*86400000).toISOString().slice(0,16));
  const [art,setArt] = useState(null);
  const [artPreview,setArtPreview] = useState("");
  const [mobileNav,setMobileNav] = useState(false);
  const [profileTab,setProfileTab] = useState("My NFTs");
  const [profileName,setProfileName] = useState("");
  const [profilePhoto,setProfilePhoto] = useState("");
  const [profilePhotoFile,setProfilePhotoFile] = useState(null);
  const [profileSaving,setProfileSaving] = useState(false);
  const [hiddenCollections,setHiddenCollections] = useState(()=>{try{return JSON.parse(localStorage.getItem("litbazaar:hidden-collections")||"{}");}catch{return {};}});
  const [recentSalesVolume,setRecentSalesVolume] = useState(0n);
  
  useEffect(()=>{
    try{localStorage.setItem("litbazaar:hidden-collections",JSON.stringify(hiddenCollections));}catch{}
  },[hiddenCollections]);

  useEffect(()=>{
    let alive=true;
    if(!account){setProfileName("");setProfilePhoto("");setProfilePhotoFile(null);return;}
    supabase.auth.getSession().then(({data})=>{
      if(!alive)return;
      const user=data?.session?.user;
      const walletAddress=user?.user_metadata?.wallet_address;
      if(user && walletAddress && walletAddress.toLowerCase()===account.toLowerCase()){
        setProfileName(user.user_metadata?.display_name || "");
        setProfilePhoto(user.user_metadata?.avatar_url || "");
      }
    }).catch(()=>{});
    return ()=>{alive=false;};
  },[account]);

  const saveProfile = async()=>{
    if(!account) {setError("Connect your wallet before editing your profile.");return;}
    if(!profileName.trim()){setError("Enter a profile name.");return;}
    if(profileName.trim().length>32){setError("Profile name must be 32 characters or less.");return;}
    try{
      setProfileSaving(true);setError("");setToast("Sign the wallet message to save your profile.");
      const {data,error:authError}=await supabase.auth.signInWithWeb3({
        chain:"ethereum",
        statement:"I authorize LitBazaar to save my public profile name and profile photo."
      });
      if(authError)throw authError;
      const userId=data.user?.id || data.session?.user?.id;
      if(!userId)throw new Error("Wallet authentication did not return a user session.");
      let avatarUrl=profilePhoto;
      if(profilePhotoFile){
        if(!/^image\/(jpeg|png|webp|gif|avif)$/.test(profilePhotoFile.type))throw new Error("Use a JPG, PNG, WEBP, GIF or AVIF image.");
        if(profilePhotoFile.size>5*1024*1024)throw new Error("Profile photo must be 5 MB or smaller.");
        const path=userId+"/profiles/"+crypto.randomUUID()+"-"+profilePhotoFile.name.replace(/[^a-zA-Z0-9._-]/g,"-");
        const {error:uploadError}=await supabase.storage.from("nft-media").upload(path,profilePhotoFile,{cacheControl:"31536000",upsert:false,contentType:profilePhotoFile.type});
        if(uploadError)throw uploadError;
        avatarUrl=supabase.storage.from("nft-media").getPublicUrl(path).data.publicUrl;
      }
      const {error:updateError}=await supabase.auth.updateUser({data:{
        display_name:profileName.trim(),avatar_url:avatarUrl,wallet_address:account.toLowerCase()
      }});
      if(updateError)throw updateError;
      setProfilePhoto(avatarUrl);setProfilePhotoFile(null);setToast("Profile saved successfully.");
    }catch(e){setError(e.shortMessage||e.message||"Could not save profile.");}
    finally{setProfileSaving(false);}
  };

  const lock = useRef(false);
  const refreshAgain = useRef(false);
  // Synchronous guard: React state updates are async, so a rapid double-click
  // must not start two collection/mint workflows before the button rerenders.
  const createLock = useRef(false);

  const owned = useMemo(()=>nfts.filter(n=>account && n.owner.toLowerCase()===account.toLowerCase()),[nfts,account]);
  const visibleListings = useMemo(()=>{
    let rows = listings.filter(l=>{
      const text = (l.name+" "+l.collectionName+" "+l.seller).toLowerCase();
      return !hiddenCollections[l.collection.toLowerCase()] && (collectionFilter==="all" || l.collection.toLowerCase()===collectionFilter.toLowerCase()) && text.includes(search.toLowerCase());
    });
    if(sort==="price-low") rows.sort((a,b)=>a.price<b.price?-1:1);
    else if(sort==="price-high") rows.sort((a,b)=>a.price>b.price?-1:1);
    else rows.sort((a,b)=>Number(b.id)-Number(a.id));
    return rows;
  },[listings,collectionFilter,search,sort,hiddenCollections]);
  // Home's Top Collections must only include collections with at least one
  // currently active Marketplace listing. Unlisted collections stay in the
  // Collections directory and Profile, but are not promoted on Home.
  const collectionRows = useMemo(()=>collections.filter(c=>!hiddenCollections[c.address.toLowerCase()]).map(c=>{
    const rows=listings.filter(l=>l.collection.toLowerCase()===c.address.toLowerCase());
    const floor=rows.reduce((min,l)=>min===null||l.price<min?l.price:min,null);
    return {...c,listedCount:rows.length,floorPrice:floor};
  }).filter(c=>c.listedCount>0).sort((a,b)=>b.listedCount-a.listedCount || b.totalMinted-a.totalMinted),[collections,listings,hiddenCollections]);
  const currentCollection = useMemo(()=>collections.find(c=>c.address.toLowerCase()===collectionFilter.toLowerCase()),[collections,collectionFilter]);
  const selectedCollectionData = useMemo(()=>collections.find(c=>c.address.toLowerCase()===selectedCollection.toLowerCase()),[collections,selectedCollection]);
  const selectedCollectionNfts = useMemo(()=>nfts.filter(n=>n.collection.toLowerCase()===selectedCollection.toLowerCase()),[nfts,selectedCollection]);
  const selectedCollectionListings = useMemo(()=>listings.filter(l=>l.collection.toLowerCase()===selectedCollection.toLowerCase()),[listings,selectedCollection]);
  const selectedCollectionFloor = useMemo(()=>selectedCollectionListings.reduce((min,l)=>min===null||l.price<min?l.price:min,null),[selectedCollectionListings]);
  const selectedCollectionOwners = useMemo(()=>{
    const owners=new Set();
    for(const nft of selectedCollectionNfts){
      const listing=selectedCollectionListings.find(l=>l.tokenId===nft.id);
      const owner=listing?.seller || nft.owner;
      if(owner) owners.add(owner.toLowerCase());
    }
    return owners.size;
  },[selectedCollectionNfts,selectedCollectionListings]);
  const selectedCollectionActivity = useMemo(()=>events.filter(e=>e.collection?.toLowerCase()===selectedCollection.toLowerCase()).slice(0,5),[events,selectedCollection]);

  const connect = async () => {
    try {
      setError("");
      if (!window.ethereum) throw new Error("MetaMask wallet was not detected.");
      const p = new BrowserProvider(window.ethereum);
      await p.send("eth_requestAccounts",[]);
      let network = await p.getNetwork();
      if (network.chainId !== CHAIN_ID) {
        try {
          await window.ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId:"0x1159"}]});
        } catch (e) {
          if (e.code !== 4902) throw e;
          await window.ethereum.request({method:"wallet_addEthereumChain",params:[{
            chainId:"0x1159",chainName:"LiteForge",nativeCurrency:{name:"zkLTC",symbol:"zkLTC",decimals:18},
            rpcUrls:[RPC],blockExplorerUrls:[EXPLORER]
          }]});
        }
      }
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      setWallet(provider);
      setAccount(await signer.getAddress());
      // Re-scan ownerOf after wallet connection so My NFTs reflects the connected buyer immediately.
      refresh().catch(e=>console.warn("Post-connect ownership refresh failed",e));
    } catch(e) { setError(e.shortMessage || e.message || "Wallet connection failed."); }
  };
  const contracts = async () => {
    if (!wallet || !account) throw new Error("Connect your wallet first.");
    const network = await wallet.getNetwork();
    if (network.chainId !== CHAIN_ID) throw new Error("Switch MetaMask to LiteForge (chain 4441).");
    const signer = await wallet.getSigner();
    return {
      nft:(address)=>new Contract(address,NFT_ABI,signer),
      market:new Contract(ADDR.market,MARKET_ABI,signer),
      auction:new Contract(ADDR.auction,AUCTION_ABI,signer),
      factory:new Contract(ADDR.factory,FACTORY_ABI,signer)
    };
  };
  const refresh = useCallback(async()=>{
    if(lock.current){refreshAgain.current=true;return;}
    lock.current = true;
    setLoading(true);
    setError("");
    try {
      const codeChecks = await Promise.all(Object.entries(ADDR).map(async ([label,address]) => ({
        label, code: await rpc.getCode(address)
      })));
      const missingCode = codeChecks.find(item => item.code === "0x");
      if (missingCode) throw new Error(missingCode.label+" contract has no bytecode at the configured address.");
      const factory = new Contract(ADDR.factory,FACTORY_ABI,rpc);
      const market = new Contract(ADDR.market,MARKET_ABI,rpc);
      const auction = new Contract(ADDR.auction,AUCTION_ABI,rpc);
      const count = Number(await factory.collectionCount());
      const primaryNft = new Contract(ADDR.nft,NFT_ABI,rpc);
      const [primaryName,primarySymbol] = await Promise.all([primaryNft.name(),primaryNft.symbol()]);
      const cols = [{address:ADDR.nft,name:primaryName,symbol:primarySymbol}];
      // Read factory collection records concurrently instead of one RPC round-trip per ID.
      const factoryRows = await Promise.all(Array.from({length:count},(_,i)=>i+1).map(async id=>{
        try { return {id,row:await factory.collections(id)}; }
        catch(e) { console.warn("Factory collection read",id,e); return null; }
      }));
      for (const entry of factoryRows) {
        if (!entry) continue;
        const c=entry.row, address=c[0];
        if (address && address!=="0x0000000000000000000000000000000000000000" && !cols.some(x=>x.address.toLowerCase()===address.toLowerCase())) {
          cols.push({address,creator:c[1],name:c[2],symbol:c[3],createdAt:Number(c[4])});
        }
      }
      // Paint collection cards as soon as the factory directory is known;
      // do not wait for the full NFT metadata scan before showing the page.
      setCollections(cols.map(c=>({...c})));
      const nextListing = Number(await market.nextListingId());
      const liveListings = [];
      // Bound concurrency to avoid overwhelming the public LiteForge RPC.
      for (let start=1; start<nextListing; start+=30) {
        const ids=Array.from({length:Math.min(30,nextListing-start)},(_,i)=>start+i);
        const rows=await Promise.all(ids.map(async id=>{
          try { return {id,row:await market.listings(id)}; }
          catch(e) { console.warn("Listing read",id,e); return null; }
        }));
        for (const entry of rows) {
          if (!entry) continue;
          const {id,row}=entry;
          if (row[4]) {
            const col = cols.find(c=>c.address.toLowerCase()===row[0].toLowerCase());
            liveListings.push({
              id:String(id),collection:row[0],tokenId:row[1].toString(),seller:row[2],price:row[3],
              name:(col?.name || "NFT")+" #"+row[1],image:col?.image || "",
              collectionName:col?.name || short(row[0]),owner:row[2]
            });
          }
        }
      }
      const nextAuction = Number(await auction.nextAuctionId());
      const liveAuctions = [];
      for (let start=1; start<nextAuction; start+=30) {
        const ids=Array.from({length:Math.min(30,nextAuction-start)},(_,i)=>start+i);
        const rows=await Promise.all(ids.map(async id=>{
          try { return {id,row:await auction.auctions(id)}; }
          catch(e) { console.warn("Auction read",id,e); return null; }
        }));
        for (const entry of rows) {
          if (!entry) continue;
          const {id,row}=entry;
          if (row[2] && row[2]!=="0x0000000000000000000000000000000000000000" && (!row[7] || (row[7] && !row[8] && row[5]!=="0x0000000000000000000000000000000000000000"))) {
            const col = cols.find(c=>c.address.toLowerCase()===row[0].toLowerCase());
            liveAuctions.push({
              id:String(id),collection:row[0],tokenId:row[1].toString(),seller:row[2],
              reserve:row[3],bid:row[4],bidder:row[5],end:Number(row[6]),finalized:row[7],claimed:row[8],
              name:(col?.name || "NFT")+" #"+row[1],image:col?.image || "",
              collectionName:col?.name || short(row[0])
            });
          }
        }
      }
      setCollections(cols);
      setListings(liveListings);
      setAuctions(liveAuctions);

      const items = [];
      for (const c of cols) {
        try {
          const nft = new Contract(c.address,NFT_ABI,rpc);
          c.owner = await nft.owner().catch(()=>c.creator || "");
          const [total,maxSupply,collectionUri,isPaused] = await Promise.all([
            nft.totalMinted(), nft.maxSupply().catch(()=>0n), nft.collectionMetadataURI().catch(()=>""), nft.paused().catch(()=>false)
          ]);
          c.paused = Boolean(isPaused);
          c.totalMinted = Number(total);
          c.maxSupply = Number(maxSupply);
          const baseMeta = await metadata(collectionUri);
          c.image = gateway(baseMeta?.image || baseMeta?.image_url || baseMeta?.animation_url || "");
          c.description = baseMeta?.description || "";
          setCollections(cols.map(item=>({...item})));
          const ids = Array.from({length:Math.min(c.totalMinted,5000)},(_,i)=>i+1);
          // Resolve a larger group concurrently, but publish completed tokens as
          // soon as metadata is ready instead of waiting for the slowest token.
          for (let offset=0; offset<ids.length; offset+=48) {
            const batch = ids.slice(offset,offset+48);
            let completedSincePaint = 0;
            await Promise.all(batch.map(async id=>{
              try {
                const [owner,uri] = await Promise.all([nft.ownerOf(id),nft.tokenURI(id)]);
                const tokenMeta = await metadata(uri);
                const md = tokenMeta || baseMeta || {};
                items.push({
                  collection:c.address,id:String(id),owner,uri,
                  name:md.name || (c.name+" #"+id),
                  description:md.description || c.description || "",
                  image:gateway(md.image || md.image_url || md.animation_url || c.image || "")
                });
                completedSincePaint++;
                // Update the UI in small groups to avoid a React render for every token.
                if (completedSincePaint >= 6) {
                  completedSincePaint = 0;
                  setNfts([...items]);
                }
              } catch { /* A burned or unreadable token must not block the rest. */ }
            }));
            // Flush any remaining completed tokens after this group.
            setNfts([...items]);
          }
        } catch(e) { console.warn("NFT collection scan",c.address,e); }
      }
      const nftMap = new Map(items.map(n=>[n.collection.toLowerCase()+":"+n.id,n]));
      // Enrich the listings and auctions that were already shown while NFT
      // artwork was loading. Marketplace pages no longer wait for full scans.
      setListings(liveListings.map(row=>{
        const item=nftMap.get(row.collection.toLowerCase()+":"+row.tokenId);
        return item?{...row,name:item.name,image:item.image||row.image,owner:item.owner}:row;
      }));
      setAuctions(liveAuctions.map(row=>{
        const item=nftMap.get(row.collection.toLowerCase()+":"+row.tokenId);
        return item?{...row,name:item.name,image:item.image||row.image}:row;
      }));
      setCollections(cols);
      setNfts(items);
      // Rolling sales volume from the latest 10,000 LiteForge blocks.
      (async()=>{try{const iface=new Contract(ADDR.market,MARKET_ABI,rpc).interface;const topic=iface.getEvent("NFTSold").topicHash;const latest=await rpc.getBlockNumber();const from=Math.max(0,latest-10000);let volume=0n;for(let start=from;start<=latest;start+=1000){const end=Math.min(latest,start+999);const logs=await rpc.getLogs({address:ADDR.market,topics:[topic],fromBlock:start,toBlock:end});for(const log of logs){const parsed=iface.parseLog({topics:log.topics,data:log.data});if(parsed?.args?.price!=null)volume+=BigInt(parsed.args.price);}}setRecentSalesVolume(volume);}catch(e){console.warn("Recent marketplace volume unavailable",e);}})();
      // Activity history is non-critical for Discover/Marketplace. Load it in the
      // background so a slow Explorer logs API cannot keep the marketplace spinner running.
      const loadActivity = async () => {
        const activity = [];
        const failures = [];
        const sources = [
          ...cols.flatMap(c=>[
            [c.address,NFT_ABI,"NFTMinted","Minted NFT"],
            [c.address,NFT_ABI,"Transfer","NFT transferred"],
            [c.address,NFT_ABI,"SaleConfigured","Mint sale configured"],
            [c.address,NFT_ABI,"RevealUpdated","Metadata reveal updated"]
          ]),
          [ADDR.factory,FACTORY_ABI,"CollectionCreated","Created collection"],
          [ADDR.factory,FACTORY_ABI,"NFTImplementationUpdated","NFT implementation updated"],
          [ADDR.market,MARKET_ABI,"NFTListed","Listed NFT"],
          [ADDR.market,MARKET_ABI,"NFTSold","NFT Sold"],
          [ADDR.market,MARKET_ABI,"ListingCancelled","Cancelled listing"],
          [ADDR.market,MARKET_ABI,"CollectionFactoryUpdated","Marketplace factory updated"],
          [ADDR.market,MARKET_ABI,"CollectionApprovalUpdated","Marketplace collection approval updated"],
          [ADDR.market,MARKET_ABI,"PlatformFeeUpdated","Marketplace fee updated"],
          [ADDR.market,MARKET_ABI,"FeeRecipientUpdated","Marketplace fee recipient updated"],
          [ADDR.auction,AUCTION_ABI,"AuctionCreated","Created auction"],
          [ADDR.auction,AUCTION_ABI,"BidPlaced","Bid placed"],
          [ADDR.auction,AUCTION_ABI,"AuctionFinalized","Finalized auction"],
          [ADDR.auction,AUCTION_ABI,"NFTClaimed","Claimed auction NFT"],
          [ADDR.auction,AUCTION_ABI,"AuctionCancelled","Cancelled auction"],
          [ADDR.auction,AUCTION_ABI,"CollectionFactoryUpdated","Auction factory updated"],
          [ADDR.auction,AUCTION_ABI,"CollectionApprovalUpdated","Auction collection approval updated"],
          [ADDR.auction,AUCTION_ABI,"Withdrawal","Auction withdrawal"]
        ];
        const results = new Array(sources.length);
        let sourceIndex = 0;
        const workers = Array.from({length:6},async()=>{
          while (sourceIndex < sources.length) {
            const current = sourceIndex++;
            const [address,abi,eventName,label] = sources[current];
            try {
              const iface = new Contract(address,abi,rpc).interface;
              const rows = await readLogs(address,iface,eventName,eventName === "BidPlaced" ? 250000 : 10000);
              results[current] = rows.map(row=>{
              const args=row.parsed.args || {};
              let eventLabel=label;
              let detail="";
              if(eventName==="NFTMinted") {
                eventLabel="NFT Minted";
                detail="Recipient "+args.to+" · Token #"+args.tokenId;
              } else if(eventName==="Transfer" && String(args.from||"").toLowerCase()==="0x0000000000000000000000000000000000000000") {
                eventLabel="NFT Minted";
                detail="Recipient "+args.to+" · Token #"+args.tokenId;
              } else if(eventName==="NFTSold")detail="Buyer "+args.buyer+" · Seller "+args.seller+" · Price "+fmt(args.price)+" zkLTC";
              else if(eventName==="BidPlaced")detail="Bidder "+args.bidder+" · Bid "+fmt(args.amount)+" zkLTC · Auction #"+args.auctionId;
              else if(eventName==="AuctionCreated")detail="Seller "+args.seller+" · Reserve "+fmt(args.reservePrice)+" zkLTC · Auction #"+args.auctionId;
              else if(eventName==="AuctionFinalized")detail="Winner "+args.winner+" · Winning bid "+fmt(args.winningBid)+" zkLTC";
              else if(eventName==="NFTClaimed")detail="Winner "+args.winner+" · Auction #"+args.auctionId;
              else if(eventName==="NFTListed")detail="Seller "+args.seller+" · Token #"+args.tokenId+" · Price "+fmt(args.price)+" zkLTC";
              else if(eventName==="Transfer")detail="From "+args.from+" · To "+args.to+" · Token #"+args.tokenId;
              else if(eventName==="NFTMinted")detail="To "+args.to+" · Token #"+args.tokenId;
              else if(eventName==="CollectionCreated")detail=args.name+" ("+args.symbol+") · Creator "+args.creator;
              else if(eventName==="Withdrawal")detail="Account "+args.account+" · "+fmt(args.amount)+" zkLTC";
              else detail=Object.entries(args).filter(([key])=>!/^\\d+$/.test(key)).map(([key,value])=>key+": "+(typeof value==="bigint"?value.toString():String(value))).join(" · ");
              const eventCollection = cols.some(c=>c.address.toLowerCase()===address.toLowerCase()) ? address : (args.nftContract || args.collection || "");
              return {label:eventLabel,tx:row.tx,block:row.block,logIndex:row.logIndex,detail,collection:eventCollection};
              });
            } catch(e) {
              console.error("Activity event unavailable",eventName,e);
              failures.push(eventName+": "+(e.shortMessage || e.message || "event query failed"));
              results[current] = [];
            }
          }
        });
        await Promise.all(workers);
        for (const rows of results) activity.push(...(rows || []));
        activity.sort((a,b)=>b.block-a.block || (b.logIndex||0)-(a.logIndex||0));
        // Activity is a compact transaction feed: keep one representative event
        // per transaction and show only the newest ten transactions.
        const latestByTransaction = new Map();
        for (const item of activity) {
          const key = String(item.tx || "").toLowerCase();
          if (key && !latestByTransaction.has(key)) latestByTransaction.set(key,item);
        }
        setEvents([...latestByTransaction.values()].slice(0,10));
        if (failures.length) {
          console.warn("Some Activity event groups could not be loaded:",failures);
          if (!activity.length) setError("Activity history is temporarily unavailable. Please refresh in a moment.");
        }
      };
      loadActivity().catch(e=>console.warn("Activity background load failed",e));
    } catch(e) {
      setError("Could not read live LiteForge data: "+(e.shortMessage || e.message || "RPC error"));
    } finally {
      setLoading(false);
      lock.current = false;
      if(refreshAgain.current){refreshAgain.current=false;setTimeout(()=>refresh(),250);}
    }
  },[]);
  useEffect(()=>{
    refresh();
    const timer = setInterval(()=>{if(document.visibilityState==="visible") refresh();},60000);
    return ()=>clearInterval(timer);
  },[refresh]);
  useEffect(()=>{
    if (!window.ethereum) return;
    const accountsChanged = ()=>{setAccount("");setWallet(null);};
    const chainChanged = ()=>{setAccount("");setWallet(null);refresh();};
    window.ethereum.on?.("accountsChanged",accountsChanged);
    window.ethereum.on?.("chainChanged",chainChanged);
    return ()=>{window.ethereum.removeListener?.("accountsChanged",accountsChanged);window.ethereum.removeListener?.("chainChanged",chainChanged);};
  },[refresh]);
  const transact = async(label,fn)=>{
    try {
      setError("");setBusy(label);setToast("Confirm the transaction in MetaMask.");
      const tx = await fn();
      setToast("Transaction submitted: "+short(tx.hash));
      const receipt = await tx.wait();
      if (!receipt || receipt.status!==1) throw new Error("Transaction reverted.");
      setToast("Confirmed on LiteForge.");
      await refresh();
      return true;
    } catch(e) {
      setError(e.shortMessage || e.reason || e.message || "Transaction failed.");
      setToast("");
      return false;
    } finally { setBusy(""); }
  };
  const toggleCollectionPause = async(item)=>{
    if(!account || item.owner?.toLowerCase()!==account.toLowerCase()) return;
    try{const c=await contracts();await transact((item.paused?"resume-collection-":"pause-collection-")+short(item.address),()=>{const collection=c.nft(item.address);return item.paused?collection.unpause():collection.pause();});}
    catch(e){setError(e.shortMessage||e.message||"Could not update collection pause state.");}
  };
  const toggleCollectionHidden = (address)=>{const key=address.toLowerCase();setHiddenCollections(current=>({...current,[key]:!current[key]}));};
  const buy = async(listing)=>{
    const c=await contracts();
    const success=await transact("buy-"+listing.id,()=>c.market.buyNFT(BigInt(listing.id),{value:listing.price}));
    if(success) setChosen(null);
  };
  const cancelListing = async(id)=>{
    const c=await contracts();
    await transact("cancel-"+id,()=>c.market.cancelListing(BigInt(id)));
  };
  const list = async()=>{
    // listToken is a collection-address:tokenId key, not a numeric token ID.
    const item = owned.find(n=>(n.collection.toLowerCase()+":"+n.id)===listToken);
    if (!item) {setError("Select an NFT owned by the connected wallet.");return;}
    if (!listPrice || !/^\d+(\.\d+)?$/.test(listPrice)) {setError("Enter a valid listing price in zkLTC.");return;}
    let price;
    try { price=parseEther(listPrice); } catch { setError("Enter a valid listing price in zkLTC."); return; }
    if (price<=0n) {setError("Price must be greater than zero.");return;}
    const c=await contracts();
    const data=coder.encode(["uint256"],[price]);
    const nft=c.nft(item.collection);
    await transact("list",()=>nft["safeTransferFrom(address,address,uint256,bytes)"](account,ADDR.market,BigInt(item.id),data));
    setModal("");
  };
  const mintMore = async()=>{
    try {
      if (!selectedCollectionData?.address) throw new Error("Select a collection first.");
      if (!/^\d+$/.test(mintQuantity) || BigInt(mintQuantity) < 1n) throw new Error("Mint quantity must be a positive whole number.");
      const quantity = BigInt(mintQuantity);
      const c = await contracts();
      const nft = c.nft(selectedCollectionData.address);
      const [owner, price, minted, cap, limit, walletMinted, start, end] = await Promise.all([
        nft.owner(), nft.mintPrice(), nft.totalMinted(), nft.maxSupply(), nft.walletLimit(),
        nft.walletMinted(account), nft.saleStartTime(), nft.saleEndTime()
      ]);
      if (owner.toLowerCase() !== account.toLowerCase()) throw new Error("Only the collection owner can mint more NFTs.");
      if (minted + quantity > cap) throw new Error("This quantity exceeds the remaining collection supply.");
      if (walletMinted + quantity > limit) throw new Error("This quantity exceeds your wallet mint limit.");
      const now = BigInt(Math.floor(Date.now()/1000));
      if (now < start) throw new Error("The mint sale has not started yet.");
      if (end > 0n && now > end) throw new Error("The mint sale has ended.");
      const success = await transact("mint-more",()=>nft.publicMint(quantity,{value:price*quantity}));
      if (success) setModal("");
    } catch(e) { setError(e.shortMessage || e.reason || e.message || "Mint failed."); }
  };
  const createAuction = async()=>{
    const item = owned.find(n=>n.collection.toLowerCase()+":"+n.id===auctionToken);
    if (!item) {setError("Select an NFT owned by this wallet.");return;}
    if (!reserve || !/^\d+(\.\d+)?$/.test(reserve)) {setError("Enter a valid reserve price.");return;}
    const c=await contracts();
    const value=parseEther(reserve);
    const data=coder.encode(["uint256","uint256"],[value,BigInt(duration)]);
    await transact("auction-create",()=>c.nft(item.collection)["safeTransferFrom(address,address,uint256,bytes)"](account,ADDR.auction,BigInt(item.id),data));
    setModal("");
  };
  const placeBid = async(a)=>{
    const value=bidInputs[a.id];
    if (!value || !/^\d+(\.\d+)?$/.test(value)) {setError("Enter a valid bid amount.");return;}
    const amount=parseEther(value);
    const minimum=a.bid>0n?a.bid+1n:a.reserve;
    if (amount<minimum) {setError("Your bid must exceed the current highest bid or reserve.");return;}
    const c=await contracts();
    await transact("bid-"+a.id,()=>c.auction.placeBid(BigInt(a.id),{value:amount}));
  };
  const doCreate = async()=>{
    if (createLock.current) return;
    createLock.current = true;
    try {
      if (!wallet || !account) throw new Error("Connect your wallet first.");
      if (!createName.trim() || !art) throw new Error("Add an NFT name and artwork.");
      const startTs=Math.floor(new Date(startAt).getTime()/1000),endTs=Math.floor(new Date(endAt).getTime()/1000);
      if (!Number.isFinite(startTs)||!Number.isFinite(endTs)||startTs<Math.floor(Date.now()/1000)-30||endTs<=startTs) throw new Error("Choose a valid sale start and end time.");
      const supply=BigInt(createSupply),limit=BigInt(createLimit),price=parseEther(createPrice);
      if (supply<1n||limit<1n||limit>supply||price<0n) throw new Error("Check supply, wallet limit and mint price.");
      setBusy("create");setError("");setToast("Sign the wallet message to upload NFT media.");
      const {data:authData,error:authError}=await supabase.auth.signInWithWeb3({chain:"ethereum",statement:"I authorize LitBazaar to upload NFT artwork and metadata for the NFT I am creating."});
      if (authError) throw authError;
      const userId=authData.user?.id || authData.session?.user?.id;
      if (!userId) throw new Error("Wallet authentication did not return a user session.");
      const imagePath=userId+"/images/"+crypto.randomUUID()+"-"+art.name.replace(/[^a-zA-Z0-9._-]/g,"-").slice(-70);
      setToast("Uploading artwork to LitBazaar storage…");
      const {error:imageError}=await supabase.storage.from("nft-media").upload(imagePath,art,{cacheControl:"31536000",upsert:false,contentType:art.type});
      if (imageError) throw imageError;
      const imageUrl=supabase.storage.from("nft-media").getPublicUrl(imagePath).data.publicUrl;
      const md={name:createName.trim(),description:createDescription.trim(),image:imageUrl};
      const metadataPath=userId+"/metadata/"+crypto.randomUUID()+".json";
      const blob=new Blob([JSON.stringify(md,null,2)],{type:"application/json"});
      const {error:mdError}=await supabase.storage.from("nft-media").upload(metadataPath,blob,{cacheControl:"31536000",upsert:false,contentType:"application/json"});
      if (mdError) throw mdError;
      const metadataUrl=supabase.storage.from("nft-media").getPublicUrl(metadataPath).data.publicUrl;
      const c=await contracts();
      const factory=c.factory;
      const symbol=createName.toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,8) || "LITNFT";
      setToast("Confirm transaction 1/4: create the collection.");
      const tx1=await factory.createCollectionWithSaleEnd({
        name:createName.trim()+" Collection",symbol,maxSupply:supply,mintPrice:price,walletLimit:limit,
        saleStartTime:BigInt(startTs),saleEndTime:BigInt(endTs),metadataURI:metadataUrl,hiddenMetadataURI:"ipfs://hidden.json"
      });
      const receipt1=await tx1.wait();
      let collectionAddress="";
      for (const log of receipt1.logs) {try {const parsed=factory.interface.parseLog(log);if(parsed?.name==="CollectionCreated"){collectionAddress=parsed.args.collectionAddress;break;}}catch{}}
      if (!collectionAddress) throw new Error("Collection created, but its address was not found in the receipt.");
      const nft=c.nft(collectionAddress);
      setToast("Confirm transaction 2/4: mint the first NFT.");
      const tx2=await nft.publicMint(1n,{value:price});const receipt2=await tx2.wait();
      let tokenId="";
      for (const log of receipt2.logs) {try {const parsed=nft.interface.parseLog(log);if(parsed?.name==="NFTMinted"){tokenId=parsed.args.tokenId.toString();break;}}catch{}}
      if (!tokenId) throw new Error("NFT minted, but its token ID was not found.");
      setToast("Confirm transaction 3/4: attach NFT metadata.");
      await (await nft.setTokenURI(BigInt(tokenId),metadataUrl)).wait();
      setToast("Confirm transaction 4/4: reveal the collection.");
      await (await nft.setReveal(true)).wait();
      setToast("Your collection and first NFT are live on LiteForge.");
      setModal("");setArt(null);setArtPreview("");setCreateName("");setCreateDescription("");
      await refresh();setPage("My NFTs");
    } catch(e) {
      setError(e.shortMessage || e.reason || e.message || "NFT creation failed.");
      setToast("");
    } finally {setBusy("");createLock.current=false;}
  };
  const openList = (item=null)=>{
    setError("");setListToken(item ? item.collection.toLowerCase()+":"+item.id : "");
    setListPrice("");setModal("list");
  };
  const openAuction = (item=null)=>{
    setError("");setAuctionToken(item ? item.collection.toLowerCase()+":"+item.id : "");
    setReserve("");setDuration("86400");setModal("auction");
  };
  const copy = async(text)=>{try{await navigator.clipboard.writeText(text);setToast("Copied to clipboard.");}catch{setError("Clipboard access was not available.");}};
  const nav = ["Discover","Marketplace","Auctions","Collections","Activity","Create"];
  const activeAuctions = auctions.filter(a=>a.end>Date.now()/1000);
  const expiredAuctions = auctions.filter(a=>a.end<=Date.now()/1000);
  const [withdrawable,setWithdrawable] = useState(0n);
  useEffect(()=>{
    if(!wallet||!account)return;
    const load=async()=>{try{const c=new Contract(ADDR.auction,AUCTION_ABI,wallet);setWithdrawable(await c.pendingWithdrawals(account));}catch{}};
    load();
  },[wallet,account,auctions]);

  const NFTCard = ({item,listed=false})=>(
    <article className="nft-card" key={(item.collection||"")+":"+(item.id||item.tokenId)}>
      <button className="artwork" onClick={()=>setChosen(item)} aria-label={"View "+item.name}>
        {item.image ? <img src={item.image} alt={item.name} loading="lazy" onError={e=>{e.currentTarget.style.display="none";}}/> : <div className="art-placeholder"><ImagePlus size={30}/><span>Artwork metadata unavailable</span></div>}
        <span className="art-tag">{listed?"LIVE LISTING":"LITVM NFT"}</span>
        <span className="art-open"><ArrowUpRight size={17}/></span>
      </button>
      <div className="nft-card-body">
        <div className="nft-card-title"><div><small>{item.collectionName || "LitBazaar"}</small><h3>{item.name}</h3></div><span className="token-number">#{item.tokenId || item.id}</span></div>
        <div className="price-line"><div><small>{listed?"PRICE":"STATUS"}</small><b>{listed ? <>{fmt(item.price)} <i>zkLTC</i></> : "Not listed"}</b></div><span>{listed?"Fixed price":"Not for sale"}</span></div>
        {listed ? <div className="card-actions">
          <button className="button-quiet" onClick={()=>setChosen(item)}>Details</button>
          {account && item.seller.toLowerCase()===account.toLowerCase()
            ? <button className="button-primary" disabled={!!busy} onClick={()=>cancelListing(item.id)}>{busy==="cancel-"+item.id?"Canceling…":"Cancel listing"}</button>
            : <button className="button-primary" disabled={!account||!!busy||item.seller.toLowerCase()===account.toLowerCase()} onClick={()=>buy(item)}>{busy==="buy-"+item.id?"Buying…":"Buy NFT"}</button>}
        </div> : <div className="card-actions">
          <button className="button-quiet" onClick={()=>setChosen(item)}>Details</button>
          {account && item.owner.toLowerCase()===account.toLowerCase() && <>
            <button className="button-primary" onClick={()=>openList(item)}>Sell</button>
            <button className="button-quiet" onClick={()=>openAuction(item)}>Auction</button>
          </>}
        </div>}
      </div>
    </article>
  );
  const CollectionCard = ({item})=>(
    <button className="collection-card" onClick={()=>{setSelectedCollection(item.address);setPage("Collection");}}>
      <div className="collection-cover">{item.image?<img src={item.image} alt={item.name}/>:<div className="art-placeholder"><Sparkles size={30}/></div>}<span>{item.symbol}</span></div>
      <div className="collection-card-body"><h3>{item.name}</h3><p>{item.totalMinted||0} minted · {item.maxSupply||"—"} supply</p><small>{short(item.address)}</small></div>
    </button>
  );

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="#" onClick={e=>{e.preventDefault();setPage("Discover");setCollectionFilter("all");}}>
        <img src="/litbazaar-logo.svg" alt=""/><span>LitBazaar</span><i>MARKET</i>
      </a>
      <nav className={mobileNav?"nav-links nav-open":"nav-links"}>
        {nav.map(item=><button key={item} className={page===item?"nav-active":""} onClick={()=>{setPage(item);setMobileNav(false);}}>{item}</button>)}
      </nav>
      <div className="topbar-actions">
        <a className="network-pill" href={EXPLORER} target="_blank" rel="noreferrer"><span/> LiteForge <b>4441</b></a>
        <button className="wallet-button" onClick={connect}><Wallet size={16}/>{account?short(account):"Connect wallet"}</button>
        {account && <button className={"profile-trigger "+(page==="Profile"?"profile-trigger-active":"")} onClick={()=>{setPage("Profile");setMobileNav(false);}} aria-label="Open profile" title="Profile">
          {profilePhoto?<img src={profilePhoto} alt="Profile"/>:<UserRound size={19}/>}
        </button>}
        <button className="mobile-menu" onClick={()=>setMobileNav(v=>!v)} aria-label="Toggle navigation">{mobileNav?<X/>:<Menu/>}</button>
      </div>
    </header>

    <main className="main-content">
      {error && <div className="notice notice-error"><span>{error}</span><button onClick={()=>setError("")}><X size={15}/></button></div>}
      {toast && <div className="notice notice-info"><span>{toast}</span><button onClick={()=>setToast("")}><X size={15}/></button></div>}

      {page==="Discover" && <section className="discover-page magic-market-home">
        <div className="market-welcome">
          <div><span className="eyebrow">LITVM · LITEFORGE TESTNET</span><h1>Welcome to LitBazaar</h1><p>Your gateway to digital collectibles.</p></div>
          <button className="button-quiet" onClick={refresh} disabled={loading}><RefreshCw size={15} className={loading?"spin":""}/> Refresh data</button>
        </div>
        <div className="discover-volume-strip market-stats">
          <div><span className="eyebrow">RECENT SALES VOLUME</span><b>{fmt(recentSalesVolume)} <i>zkLTC</i></b><small>Rolling last 10,000 LiteForge blocks</small></div>
          <div><span className="eyebrow">ACTIVE LISTINGS</span><b>{visibleListings.length.toLocaleString()}</b><small>Live NFTs available to collect</small></div>
          <div><span className="eyebrow">LIVE COLLECTIONS</span><b>{collectionRows.length.toLocaleString()}</b><small>Visible collections on LitBazaar</small></div>
        </div>
        <div className="market-section-head"><div><span className="eyebrow">TRENDING ON LITBAZAAR</span><h2>Top Collections</h2><p>Ranked by active listings and minted supply · Live contract data.</p></div><span className="live-label"><i/> LIVE ON-CHAIN</span></div>
        <div className="discover-toolbar market-searchbar"><div className="search-box"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search collections or NFTs"/></div></div>
        {loading && !collections.length ? <div className="loading-state"><LoaderCircle className="spin" size={24}/>Reading LiteForge contracts…</div> :
          <div className="collections-table-wrap"><table className="collections-table"><thead><tr><th># / Collection</th><th>Floor price</th><th>Items</th><th>Listed</th></tr></thead><tbody>
            {collectionRows.filter(c=>(c.name+" "+c.symbol).toLowerCase().includes(search.toLowerCase())).map((c,index)=><tr key={c.address}>
              <td><div className="ranked-collection"><span className="collection-rank">{index+1}</span><button className="collection-table-name" onClick={()=>{setSelectedCollection(c.address);setPage("Collection");}}>{c.image?<img src={c.image} alt=""/>:<span className="collection-table-icon"><ShoppingBag size={17}/></span>}<span><b>{c.name}</b><small>{c.symbol||short(c.address)}</small></span></button></div></td>
              <td className="table-price">{c.floorPrice===null?<span className="no-floor">—</span>:<><b>{fmt(c.floorPrice)}</b><small>zkLTC</small></>}</td>
              <td><b>{Number(c.totalMinted||0).toLocaleString()}</b></td>
              <td><b>{c.listedCount.toLocaleString()}</b></td>
            </tr>)}
            {!collectionRows.length&&<tr><td colSpan="4" className="table-empty">No visible collections found on the configured contracts.</td></tr>}
          </tbody></table></div>}
        <div className="recent-listings-heading market-listings-heading"><div><span className="eyebrow">FRESH FROM THE MARKET</span><h2>Recently Listed NFTs</h2><p>Buy directly from active on-chain listings.</p></div><button className="button-quiet" onClick={()=>setPage("Marketplace")}>Explore marketplace <ArrowUpRight size={14}/></button></div>
        {visibleListings.length ? <div className="nft-grid">{visibleListings.slice(0,8).map(item=><NFTCard item={item} listed key={item.id}/>)}</div> :
          <div className="empty-state compact-empty"><ShoppingBag size={28}/><h2>No active listings yet</h2><p>When an NFT is listed on LitBazaar, it will appear here with its live on-chain price.</p></div>}
      </section>}

      {page==="Marketplace" && <section className="marketplace-page">
        <div className="market-welcome"><div><span className="eyebrow">LITBAZAAR · SECONDARY MARKET</span><h1>Explore NFTs</h1><p>Discover and collect NFTs listed by the LitBazaar community.</p></div><span className="live-label"><i/> LIVE ON-CHAIN</span></div>
        <div className="discover-volume-strip market-stats market-stats-compact">
          <div><span className="eyebrow">RECENT SALES VOLUME</span><b>{fmt(recentSalesVolume)} <i>zkLTC</i></b><small>Rolling last 10,000 LiteForge blocks</small></div>
          <div><span className="eyebrow">AVAILABLE TO BUY</span><b>{visibleListings.length.toLocaleString()}</b><small>Active listings across visible collections</small></div>
        </div>
        <div className="marketplace-toolbar"><div className="search-box"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search NFTs or collections"/></div>
          <div className="marketplace-filters"><select value={collectionFilter} onChange={e=>setCollectionFilter(e.target.value)}><option value="all">All collections</option>{collections.filter(c=>!hiddenCollections[c.address.toLowerCase()]).map(c=><option key={c.address} value={c.address}>{c.name}</option>)}</select>
          <select value={sort} onChange={e=>setSort(e.target.value)}><option value="newest">Recently listed</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></div>
        </div>
        <div className="market-section-head marketplace-results-head"><div><span className="eyebrow">LIVE LISTINGS</span><h2>All NFTs</h2><p>{visibleListings.length.toLocaleString()} items currently available.</p></div></div>
        {visibleListings.length?<div className="nft-grid">{visibleListings.map(item=><NFTCard item={item} listed key={item.id}/>)}</div>:<div className="empty-state"><ShoppingBag size={32}/><h2>No active listings found</h2><p>There are no matching live listings in the on-chain Marketplace contract.</p></div>}
      </section>}

      {page==="Auctions" && <section>
        <div className="section-heading"><div><span className="eyebrow">ON-CHAIN BIDDING</span><h1>Auctions</h1><p>Live auctions and ended auctions awaiting finalization.</p></div><button className="button-primary" onClick={()=>openAuction()}><Plus size={16}/> Create auction</button></div>
        {account && withdrawable>0n && <div className="withdraw-panel"><div><small>AVAILABLE AUCTION PROCEEDS</small><b>{fmt(withdrawable)} zkLTC</b></div><button className="button-primary" disabled={!!busy} onClick={async()=>{const c=await contracts();await transact("withdraw",()=>c.auction.withdraw());}}>Withdraw</button></div>}
        {auctions.filter(a=>!hiddenCollections[a.collection.toLowerCase()]).length ? <div className="auction-grid">{auctions.filter(a=>!hiddenCollections[a.collection.toLowerCase()]).map(a=>{
          const ended=a.end<=Date.now()/1000;
          const isSeller=account&&a.seller.toLowerCase()===account.toLowerCase();
          const isWinner=account&&a.bidder.toLowerCase()===account.toLowerCase();
          return <article className="auction-card" key={a.id}><div className="auction-art">{a.image?<img src={a.image} alt={a.name}/>:<div className="art-placeholder"><Gavel size={28}/></div>}<span>{ended?"ENDED":"LIVE AUCTION"}</span></div><div className="auction-body"><small>{a.collectionName} · #{a.tokenId}</small><h3>{a.name}</h3><div className="auction-stats"><div><small>HIGH BID</small><b>{fmt(a.bid>0n?a.bid:a.reserve)} zkLTC</b></div><div><small>{ended?"ENDED":"ENDS"}</small><b>{new Date(a.end*1000).toLocaleString()}</b></div></div>
          {!a.finalized && !ended && !isSeller && <div className="bid-row"><input placeholder="Bid in zkLTC" value={bidInputs[a.id]||""} onChange={e=>setBidInputs(v=>({...v,[a.id]:e.target.value}))}/><button className="button-primary" disabled={!account||!!busy} onClick={()=>placeBid(a)}>Bid</button></div>}
          {!a.finalized && ended && <button className="button-primary full" disabled={!!busy} onClick={async()=>{const c=await contracts();await transact("finalize-"+a.id,()=>c.auction.finalizeAuction(BigInt(a.id)));}}>Finalize auction</button>}
          {a.finalized && isWinner && !a.claimed && <button className="button-primary full" onClick={async()=>{const c=await contracts();await transact("claim-"+a.id,()=>c.auction.claimNFT(BigInt(a.id)));}}>Claim NFT</button>}
          {!a.finalized && isSeller && a.bid===0n && <button className="button-quiet full" onClick={async()=>{const c=await contracts();await transact("auction-cancel-"+a.id,()=>c.auction.cancelAuction(BigInt(a.id)));}}>Cancel auction</button>}
          </div></article>;
        })}</div> : <div className="empty-state"><Gavel size={32}/><h2>No auctions found</h2><p>Active auctions will appear here after an NFT is transferred to the Auction contract with its reserve price and duration.</p></div>}
      </section>}

      {page==="Collections" && <section><div className="section-heading"><div><span className="eyebrow">FACTORY REGISTERED</span><h1>Collections</h1><p>Discover NFT collections built on LitVM. Explore unique digital assets, view collection details, track floor prices and find your next favorite collection.</p></div></div>
        <div className="collection-grid">{collections.filter(c=>!hiddenCollections[c.address.toLowerCase()]).map(c=><CollectionCard item={c} key={c.address}/>)}</div>
        {!collections.filter(c=>!hiddenCollections[c.address.toLowerCase()]).length&&<div className="empty-state"><Grid2X2 size={32}/><h2>No collections found</h2><p>Collection records are read from the Factory contract.</p></div>}
      </section>}

      {page==="Collection" && <section>
        <div className="section-heading"><div><span className="eyebrow">COLLECTION DETAILS</span><h1>{selectedCollectionData?.name || "Collection"}</h1><p>{selectedCollectionData?.symbol || ""} · {selectedCollectionNfts.length} minted NFTs · {selectedCollectionData?.maxSupply || "—"} supply</p></div><button className="button-quiet" onClick={()=>setPage("Collections")}><ArrowLeft size={15}/> Back to collections</button></div>
        <div className="collection-detail-meta"><span>Contract: {short(selectedCollectionData?.address || selectedCollection)}</span><div className="collection-detail-actions">{account && selectedCollectionData?.owner?.toLowerCase()===account.toLowerCase() && <button className="button-primary" onClick={()=>{setMintQuantity("1");setModal("mint");}}>Mint more</button>}<a href={EXPLORER+"/address/"+(selectedCollectionData?.address || selectedCollection)} target="_blank" rel="noreferrer">View contract <ExternalLink size={14}/></a></div></div>
         <div className="collection-metrics">
           <div><small>FLOOR PRICE</small><b>{selectedCollectionFloor===null?"—":fmt(selectedCollectionFloor)+" zkLTC"}</b></div>
           <div><small>ITEMS</small><b>{selectedCollectionData?.totalMinted ?? selectedCollectionNfts.length}</b></div>
           <div><small>OWNERS</small><b>{selectedCollectionOwners}</b></div>
           <div><small>ACTIVE LISTINGS</small><b>{selectedCollectionListings.length}</b></div>
         </div>
        {selectedCollectionNfts.length ? <div className="nft-grid">{selectedCollectionNfts.map(nft=>{const listing=selectedCollectionListings.find(l=>l.tokenId===nft.id);const item=listing?{...nft,...listing,tokenId:nft.id}:nft;return <NFTCard item={item} listed={!!listing} key={nft.collection+":"+nft.id}/>;})}</div> : <div className="empty-state"><ImagePlus size={32}/><h2>No minted NFTs found</h2><p>This collection has no readable minted token records yet.</p></div>}
         <div className="collection-activity"><div className="market-section-head"><div><span className="eyebrow">ON-CHAIN HISTORY</span><h2>Recent Collection Activity</h2></div></div>
           {selectedCollectionActivity.length ? <div className="activity-list">{selectedCollectionActivity.map((e,i)=><div className="activity-item" key={e.tx+":"+i}><span className="activity-icon"><Activity size={17}/></span><div><b>{e.label}</b><small>{e.detail?e.detail+" · ":""}Block {e.block}</small></div><a href={EXPLORER+"/tx/"+e.tx} target="_blank" rel="noreferrer"><ExternalLink size={15}/></a></div>)}</div> : <p className="profile-section-note">No collection-specific events are currently indexed.</p>}
         </div>
      </section>}

      {page==="Activity" && <section><div className="section-heading"><div><span className="eyebrow">CONTRACT EVENTS</span><h1>Activity</h1><p>Track every on-chain action across LitBazaar. Explore the latest NFT listings, sales, bids, auctions, royalty payments and withdrawals — all in one place.</p></div><button className="button-quiet" onClick={refresh}><RefreshCw size={15}/> Refresh</button></div>
        <div className="activity-list">{events.map((e,i)=><div className="activity-item" key={e.tx+":"+i}><span className="activity-icon"><Activity size={17}/></span><div><b>{e.label}</b><small>{e.detail?e.detail+" · ":""}Block {e.block}</small></div><a href={EXPLORER+"/tx/"+e.tx} target="_blank" rel="noreferrer"><ExternalLink size={15}/></a></div>)}</div>
        {!events.length&&<div className="empty-state"><Activity size={32}/><h2>No indexed events</h2><p>No recent contract transactions were found. New activity will appear here automatically.</p></div>}
      </section>}

      {page==="Profile" && <section className="profile-page">
        {!account?<div className="empty-state"><Wallet size={32}/><h2>Connect your wallet</h2><p>Connect MetaMask to open your LitBazaar profile.</p><button className="button-primary" onClick={connect}>Connect wallet</button></div>:<>
          <div className="section-heading"><div><span className="eyebrow">YOUR LITBAZAAR ACCOUNT</span><h1>Profile</h1><p>Manage your public profile, NFTs and collections.</p></div></div>
          <div className="profile-panel">
            <div className="profile-avatar-wrap">
              {profilePhoto?<img className="profile-avatar" src={profilePhoto} alt="Profile photo"/>:<div className="profile-avatar profile-avatar-empty"><UserRound size={34}/></div>}
              <label className="profile-photo-pick"><ImagePlus size={14}/> Change photo<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={e=>{const file=e.target.files?.[0];if(file){setProfilePhotoFile(file);setProfilePhoto(URL.createObjectURL(file));}}}/></label>
            </div>
            <div className="profile-fields">
              <label>Profile name<input value={profileName} onChange={e=>setProfileName(e.target.value)} maxLength={32} placeholder="Enter your display name"/></label>
              <label>Wallet address<input value={account} readOnly/></label>
              <button className="button-primary" onClick={saveProfile} disabled={profileSaving}>{profileSaving?<LoaderCircle size={15} className="spin"/>:<Check size={15}/>} {profileSaving?"Saving profile…":"Save profile"}</button>
            </div>
          </div>
          <div className="profile-tabs">
            {["My NFTs","My Collections"].map(tab=><button key={tab} className={profileTab===tab?"profile-tab-active":""} onClick={()=>setProfileTab(tab)}>{tab} <span>{tab==="My NFTs"?owned.length:collections.filter(c=>c.creator?.toLowerCase()===account.toLowerCase()).length}</span></button>)}
            <button className="button-quiet profile-refresh" onClick={refresh}><RefreshCw size={14}/> Refresh</button>
          </div>
          {profileTab === "My NFTs" ? (
            owned.length ? (
              <div>
                <p className="profile-section-note">Your NFTs are shown below. Use Sell or Auction to manage an NFT you own.</p>
                <div className="nft-grid">{owned.map(item=><NFTCard item={item} key={item.collection+":"+item.id}/>)}</div>
              </div>
            ) : (
              <div className="empty-state"><ImagePlus size={32}/><h2>No NFTs in this wallet</h2><p>NFTs you own will appear here automatically from the LiteForge contracts.</p></div>
            )
          ) : (
            collections.filter(c=>c.creator?.toLowerCase()===account.toLowerCase()).length ? (
              <div className="collection-grid">
                {collections.filter(c=>c.creator?.toLowerCase()===account.toLowerCase()).map(item=>(
                  <article className="collection-card profile-collection-card" key={item.address}>
                    <div className="collection-card-art">{item.image?<img src={item.image} alt={item.name}/>:<div className="collection-placeholder"><Sparkles size={30}/></div>}<span>{item.symbol}</span></div>
                    <div className="collection-card-body">
                      <h3>{item.name}</h3><p>{item.totalMinted||0} minted · {item.maxSupply||"—"} supply</p><small>{short(item.address)}</small>
                      <div className="collection-management-status">
                        <span className={item.paused ? "collection-status-paused" : "collection-status-live"}>{item.paused ? "Minting & transfers paused" : "Collection active"}</span>
                        {hiddenCollections[item.address.toLowerCase()] && <span className="collection-status-hidden">Hidden from directory</span>}
                      </div>
                      <div className="profile-collection-actions">
                        <button className="button-quiet" onClick={()=>{setSelectedCollection(item.address);setPage("Collection");}}>Manage</button>
                        <button className="button-quiet" disabled={item.owner?.toLowerCase()!==account.toLowerCase()||!!busy} onClick={()=>toggleCollectionPause(item)}>{item.paused ? "Resume" : "Pause"}</button>
                        <button className="button-quiet" onClick={()=>toggleCollectionHidden(item.address)}>{hiddenCollections[item.address.toLowerCase()] ? "Show" : "Hide"}</button>
                        <button className="button-primary" disabled={!!busy||item.owner?.toLowerCase()!==account.toLowerCase()||item.paused} onClick={()=>{setSelectedCollection(item.address);setMintQuantity("1");setModal("mint");}}><Plus size={14}/> Mint NFT</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty-state"><Grid2X2 size={32}/><h2>No collections created yet</h2><p>Collections created by this wallet will appear here.</p></div>
            )
          )}
        </>}
      </section>}

      {page==="Create" && <section className="create-page"><div className="section-heading"><div><span className="eyebrow">CREATE ON LITFORGE</span><h1>Create an NFT</h1><p>Create a collection, mint the first NFT and attach metadata using the deployed contracts.</p></div></div>
        <div className="create-layout"><div className="create-form">
          <label>NFT name<input value={createName} onChange={e=>setCreateName(e.target.value)} placeholder="e.g. Litecoin Genesis"/></label>
          <label>Description<textarea rows="3" value={createDescription} onChange={e=>setCreateDescription(e.target.value)} placeholder="Tell collectors about your NFT"/></label>
          <div className="form-two"><label>Mint price (zkLTC)<input type="number" min="0" step="0.000001" value={createPrice} onChange={e=>setCreatePrice(e.target.value)}/></label><label>Total supply<input type="number" min="1" value={createSupply} onChange={e=>setCreateSupply(e.target.value)}/></label></div>
          <div className="form-two"><label>Wallet mint limit<input type="number" min="1" value={createLimit} onChange={e=>setCreateLimit(e.target.value)}/></label><label>Start date<input type="datetime-local" value={startAt} onChange={e=>setStartAt(e.target.value)}/></label></div>
          <label>End date<input type="datetime-local" value={endAt} onChange={e=>setEndAt(e.target.value)}/></label>
          <label className="upload-box"><ImagePlus size={22}/><b>{art?art.name:"Upload NFT artwork"}</b><small>JPG, PNG, WEBP, GIF or AVIF · up to 10 MB</small><input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>10*1024*1024){setError("Artwork must be 10 MB or smaller.");return;}setArt(file);setArtPreview(URL.createObjectURL(file));}}/></label>
          <button className="button-primary full" disabled={!account||!!busy||!art||!createName.trim()} onClick={doCreate}>{busy==="create"?"Creating on LiteForge…":"Create collection + mint NFT"}</button>
          <small className="form-note">This flow uses four wallet transactions: create collection, mint, set token URI and reveal. Public mint does not accept an image URI, so metadata is attached using the collection owner's setTokenURI function.</small>
        </div><div className="create-preview"><span className="eyebrow">PREVIEW</span>{artPreview?<img src={artPreview} alt="NFT preview"/>:<div className="preview-placeholder"><ImagePlus size={34}/><span>Your artwork preview</span></div>}<div><small>{createName||"Untitled NFT"}</small><h3>{createName||"Your NFT"}</h3><p>{createDescription||"Your NFT description will appear here."}</p><b>{createPrice||"0"} zkLTC</b></div></div></div>
      </section>}

      <footer className="site-footer"><span>LitBazaar <i>·</i> Built on LitVM</span><a href={EXPLORER} target="_blank" rel="noreferrer">LiteForge Explorer <ExternalLink size={13}/></a><span>Testnet · Chain 4441 · zkLTC</span></footer>
    </main>

    {modal==="mint" && <div className="modal-backdrop" onClick={()=>setModal("")}><section className="modal-card" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setModal("")}><X/></button><span className="eyebrow">COLLECTION MINT</span><h2>Mint more NFTs</h2><p>Total supply is the collection cap. Only the collection owner can mint, and the contract enforces remaining supply, wallet limit, sale window and exact mint price.</p><label>Quantity<input type="number" min="1" step="1" value={mintQuantity} onChange={e=>setMintQuantity(e.target.value)} placeholder="1"/></label><button className="button-primary full" disabled={!account||!!busy||!mintQuantity||!/^\d+$/.test(mintQuantity)||BigInt(mintQuantity||"0")<1n} onClick={mintMore}>{busy==="mint-more"?"Minting…":"Mint NFTs"}</button></section></div>}
    {modal==="list" && <div className="modal-backdrop" onClick={()=>setModal("")}><section className="modal-card" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setModal("")}><X/></button><span className="eyebrow">SELL YOUR NFT</span><h2>List on Marketplace</h2><p>Choose an NFT you own and set its price. Listing uses one safeTransferFrom transaction with encoded price data—no separate approval transaction.</p><label>Your NFT<select value={listToken} onChange={e=>setListToken(e.target.value)}><option value="">Select NFT</option>{owned.map(n=><option key={n.collection+":"+n.id} value={n.collection.toLowerCase()+":"+n.id}>{n.name} · #{n.id}</option>)}</select></label><label>Price (zkLTC)<input type="number" min="0" step="0.000001" value={listPrice} onChange={e=>setListPrice(e.target.value)} placeholder="0.05"/></label><button className="button-primary full" disabled={!account||!!busy||!listToken||!listPrice} onClick={list}>{busy==="list"?"Confirm in wallet…":"List NFT"}</button></section></div>}
    {modal==="auction" && <div className="modal-backdrop" onClick={()=>setModal("")}><section className="modal-card" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setModal("")}><X/></button><span className="eyebrow">START AN AUCTION</span><h2>Create auction</h2><p>The NFT transfers directly to the Auction contract in one wallet transaction.</p><label>Your NFT<select value={auctionToken} onChange={e=>setAuctionToken(e.target.value)}><option value="">Select NFT</option>{owned.map(n=><option key={n.collection+":"+n.id} value={n.collection.toLowerCase()+":"+n.id}>{n.name} · #{n.id}</option>)}</select></label><label>Reserve price (zkLTC)<input type="number" min="0" step="0.000001" value={reserve} onChange={e=>setReserve(e.target.value)} placeholder="0.05"/></label><label>Duration<select value={duration} onChange={e=>setDuration(e.target.value)}><option value="3600">1 hour</option><option value="86400">1 day</option><option value="604800">7 days</option><option value="2592000">30 days</option></select></label><button className="button-primary full" disabled={!account||!!busy||!auctionToken||!reserve} onClick={createAuction}>Create auction</button></section></div>}
    {chosen && <div className="modal-backdrop" onClick={()=>setChosen(null)}><section className="detail-card" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setChosen(null)}><X/></button>{chosen.image?<img src={chosen.image} alt={chosen.name}/>:<div className="preview-placeholder"><ImagePlus size={32}/></div>}<span className="eyebrow">NFT DETAILS</span><h2>{chosen.name}</h2><p>{chosen.description||"No description available."}</p>{(()=>{const collection=collections.find(c=>c.address.toLowerCase()===chosen.collection?.toLowerCase());const creator=collection?.creator||collection?.owner||"Not available";const isListed=chosen.price!==undefined&&chosen.seller;return <><dl><dt>Token ID</dt><dd>#{chosen.tokenId||chosen.id}</dd><dt>Collection</dt><dd>{chosen.collectionName||collection?.name||"LitBazaar"}</dd><dt>Owner</dt><dd>{short(chosen.seller||chosen.owner)}</dd><dt>Creator</dt><dd>{short(creator)}</dd><dt>Price</dt><dd>{isListed?fmt(chosen.price)+" zkLTC":"Not listed for sale"}</dd><dt>Contract</dt><dd>{short(chosen.collection)}</dd></dl><div className="detail-actions">{isListed&&chosen.seller?.toLowerCase()!==account?.toLowerCase()&&<button className="button-primary" disabled={!account||!!busy} onClick={()=>buy(chosen)}>{busy==="buy-"+chosen.id?"Buying…":"Buy NFT"}</button>}<button className="button-quiet" disabled title="Make Offer is not supported by the currently deployed Marketplace contract.">Make Offer · Coming soon</button></div><p className="detail-note">Offers are not enabled in the current on-chain Marketplace contract yet.</p></>})()}<a href={EXPLORER+"/address/"+chosen.collection} target="_blank" rel="noreferrer">View contract <ExternalLink size={14}/></a></section></div>}
    {loading && listings.length>0 && <div className="refresh-indicator"><LoaderCircle className="spin" size={14}/> Syncing on-chain data</div>}
  </div>;
}
export default App;
