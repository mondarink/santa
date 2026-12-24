import type { DistrictId } from './lib/houses';

export type GiftStatus =
  | 'pending'
  | 'ordered'
  | 'arrived_pvz'
  | 'pickup_day_chosen'
  | 'code_sent'
  | 'picked_up'
  | 'issue'
  | 'ready_for_pickup'; // legacy alias kept for backwards DB safety

export type MarketplaceType = 'wb' | 'ozon';
export type MessengerChannel = 'telegram' | 'max';
export type WaveVoteChoice = 'day1' | 'day2' | 'day3' | 'any';

export interface Participant {
  id: string;
  nick: string;
  district: DistrictId;
  building: number; // 1..7 (Svetly) or 101..126 (Preobrazhensky)
  entrance: number; // 1..entrances
  interests: string;
  wishes: string;
  isReserveSanta: boolean;
  consentGiven: boolean;
  registeredAt: string;
  pinCode: string;
  preferredMessenger: MessengerChannel;
  linkToken: string;
  telegramConnected: boolean;
  maxConnected: boolean;
  telegramUsername?: string | null;
  telegramChatId?: string | null;
  maxDisplayName?: string | null;
  pickupCode: string | null;
  assignedRecipientId: string | null;
  giftStatus: GiftStatus;
  orderMarketplace: MarketplaceType | null;
  orderPvzAddress: string | null;
  orderEtaLabel?: string | null;
  pickupTargetDate: string | null;
  pickupDayLabel: string | null;
  pickupCodeText: string | null;
  hasPickupQrImage: boolean;
  issueNote: string | null;
  coveredByReserveId: string | null;
  isExcluded: boolean;
  waveGroupId: string | null;
  waveVote: WaveVoteChoice | null;
  waveDay1Date: string | null;
  waveDay2Date: string | null;
  waveDay3Date?: string | null;
  waveAgreedDate: string | null;
  waveVoteStartedAt: string | null;
  waveCodeSubmittedAt: string | null;
  waveUnlockedAt: string | null;
  orderedAt: string | null;
  freshCodeRequestedAt: string | null;
  pvzArrivedAt?: string | null;
  pvzStorageDeadlineDate?: string | null;
  pvzStorageDeadlineSource?: 'exact' | 'estimated' | null;
  earlyRescueState?: string | null;
  botBlockedAt?: string | null;
  botBlockedChannel?: MessengerChannel | null;
  botBlockedReason?: string | null;
  emergencyPhone?: string | null;
  reorderedAt?: string | null;
  isTest?: boolean;
  isDemo?: boolean;
}

export type WaveCircleEdgeKind = 'missing' | 'ordered' | 'pvz' | 'urgent' | 'done';

export interface WaveCircleNodeSummary {
  slot: number;
  isMe: boolean;
  label: string;
  outgoingMissing: boolean;
  outgoingCodeSubmitted: boolean;
  incomingKind: WaveCircleEdgeKind;
  incomingDaysLeft: number | null;
}

export interface WaveCircleEdgeSummary {
  fromSlot: number;
  toSlot: number;
  kind: WaveCircleEdgeKind;
  shortLabel: string;
  detailLabel: string;
}

export interface WaveCircleSummary {
  waveLabel: string;
  nodes: WaveCircleNodeSummary[];
  edges: WaveCircleEdgeSummary[];
}

export interface WaveStatusSummary {
  waveGroupId: string;
  waveLabel?: string;
  totalMembers: number;
  orderedCount?: number;
  arrivedCount: number;
  pickedUpCount?: number;
  votedCount: number;
  submittedCount: number;
  day1Date: string | null;
  day2Date: string | null;
  day3Date?: string | null;
  agreedDate: string | null;
  myVote: WaveVoteChoice | null;
  myCodeSubmitted: boolean;
  recipientCodeSubmitted: boolean;
  unlocked: boolean;
  voteStartedAt: string | null;
  latestEtaDateIso?: string | null;
  latestEtaLabel?: string | null;
  unknownEtaCount?: number;
  circle?: WaveCircleSummary | null;
}

export interface HelperMember {
  id: string;
  nick: string;
  building: number;
  role: string;
  canAccessAdmin?: boolean;
  adminCode?: string | null;
}

export interface ChecklistItem {
  id: string;
  label: string;
  deadline: string;
  done: boolean;
}

export interface DistrictEventState {
  registrationOpen: boolean;
  pairedAt: string | null;
  pvzAnnouncedAt: string | null;
  autoExcludedAt: string | null;
}

export type OfferMetaSource = 'default' | 'parsed' | 'fetched' | 'manual';

export interface AffiliateOffer {
  id: string;
  title: string;
  marketplace: MarketplaceType;
  priceRub: number;
  priceSource?: OfferMetaSource;
  rating: number;
  reviewsCount: number;
  deliveryDaysMax: number;
  deliveryLabel: string;
  deliverySource?: OfferMetaSource;
  keywords: string;
  allergenTags: string;
  affiliateUrl: string;
  isUniversal: boolean;
  isActive: boolean;
  clickCount: number;
  legalText?: string;
  imageUrl?: string;
  sourceProvider?: 'manual';
  commissionLabel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecommendedGiftItem {
  id: string;
  title: string;
  marketplace: MarketplaceType;
  priceRub: number;
  priceSource?: OfferMetaSource;
  rating: number;
  reviewsCount: number;
  deliveryDaysMax: number;
  deliveryLabel: string;
  deliverySource?: OfferMetaSource;
  affiliateUrl: string;
  matchReason: string;
  shortDescription?: string;
  legalText?: string;
  imageUrl?: string;
  isSearchFallback?: boolean;
}

export interface AffiliateSettings {
  enabled: boolean;
  disclosureNote: string;
  ozonSearchDeeplinkTemplate: string;
  wbSearchDeeplinkTemplate: string;
  telegramPreviewMode?: 'tracked' | 'direct';
}

export interface EventSettings {
  eventName: string;
  chatSize: number;
  buildingsCount: number;
  budget: string;
  pickupLocation: string;
  pickupHours: string;
  registrationOpen: boolean;
  pairedAt: string | null;
  pvzAnnouncedAt: string | null;
  autoExcludeEnabled: boolean;
  autoExcludeDeadlineIso: string;
  autoExcludedAt: string | null;
  virtualPickupStartedAt?: string | null;
  districts: Record<DistrictId, DistrictEventState>;
  helpers: HelperMember[];
  checklist: ChecklistItem[];
  affiliate?: AffiliateSettings;
}

export type BroadcastAudience =
  | 'all'
  | 'main'
  | 'reserve'
  | 'issues'
  | 'unlinked'
  | 'not_ordered'
  | 'waiting_for_order'
  | 'ordered_no_eta'
  | 'arrived_no_storage_date'
  | 'wave_waiting'
  | 'active_orders';

export interface BroadcastLog {
  id: string;
  audience: BroadcastAudience;
  templateTitle: string;
  message: string;
  recipientCount: number;
  telegramSentCount: number;
  maxSentCount: number;
  sentAt: string;
}

export interface DistrictPublicSummary {
  id: DistrictId;
  name: string;
  shortName: string;
  subtitle: string;
  buildingsCount: number;
  registrationOpen: boolean;
  pairedAt: string | null;
  pvzAnnouncedAt: string | null;
  totalMainParticipants: number;
}

export interface PublicStatsResponse {
  eventName: string;
  chatSize: number;
  buildingsCount: number;
  budget: string;
  pickupLocation: string;
  pickupHours: string;
  registrationOpen: boolean;
  pairedAt: string | null;
  pvzAnnouncedAt: string | null;
  autoExcludeEnabled?: boolean;
  autoExcludeDeadlineIso?: string;
  totalMainParticipants: number;
  totalReserveSantas: number;
  orderedCount?: number;
  arrivedCount?: number;
  pickedUpCount?: number;
  virtualPickupStartedAt?: string | null;
  districts: Record<DistrictId, DistrictPublicSummary>;
  telegramBotUsername: string | null;
  telegramBotEnabled: boolean;
  maxBotUsername: string | null;
  maxBotEnabled: boolean;
}

export interface NeighborNotificationItem {
  id: string;
  channel: MessengerChannel;
  title: string;
  body: string;
  createdAt: string;
}

export interface NeighborLookupResponse {
  participant: {
    id: string;
    nick: string;
    district: DistrictId;
    building: number;
    entrance: number;
    interests: string;
    wishes: string;
    isReserveSanta: boolean;
    pinCode: string;
    preferredMessenger: MessengerChannel;
    linkToken: string;
    telegramConnected: boolean;
    maxConnected: boolean;
    giftStatus: GiftStatus;
    orderMarketplace: MarketplaceType | null;
    orderPvzAddress: string | null;
    orderEtaLabel?: string | null;
    pickupTargetDate: string | null;
    pickupDayLabel: string | null;
    pickupCodeText: string | null;
    pickupQrImage: string | null;
    issueNote: string | null;
    isExcluded: boolean;
    waveGroupId: string | null;
    waveVote: WaveVoteChoice | null;
    waveDay1Date: string | null;
    waveDay2Date: string | null;
    waveDay3Date?: string | null;
    waveAgreedDate: string | null;
    waveCodeSubmittedAt: string | null;
    waveUnlockedAt: string | null;
    freshCodeRequestedAt: string | null;
    pvzArrivedAt?: string | null;
    pvzStorageDeadlineDate?: string | null;
    pvzStorageDeadlineSource?: 'exact' | 'estimated' | null;
    earlyRescueState?: string | null;
    botBlockedAt?: string | null;
    botBlockedChannel?: MessengerChannel | null;
    botBlockedReason?: string | null;
    emergencyPhone?: string | null;
    emergencyPhoneRequested?: boolean;
    reorderedAt?: string | null;
    santaThanksSent?: boolean;
    prePickupVerified?: boolean;
    isTest?: boolean;
  };
  recipient: {
    id: string;
    nick: string;
    district: DistrictId;
    building: number;
    entrance: number;
    interests: string;
    wishes: string;
    giftStatus: GiftStatus;
    orderMarketplace: MarketplaceType | null;
    orderPvzAddress: string | null;
    orderEtaLabel?: string | null;
    pickupTargetDate: string | null;
    pickupDayLabel: string | null;
    pickupCodeText: string | null;
    hasPickupQrImage: boolean;
    waveGroupId: string | null;
    waveCodeSubmittedAt: string | null;
    waveUnlockedAt: string | null;
    freshCodeRequestedAt: string | null;
    pvzArrivedAt?: string | null;
    pvzStorageDeadlineDate?: string | null;
    pvzStorageDeadlineSource?: 'exact' | 'estimated' | null;
    earlyRescueState?: string | null;
    waveVote?: WaveVoteChoice | null;
  } | null;
  wave: WaveStatusSummary | null;
  recipientWave?: WaveStatusSummary | null;
  isDayReached: boolean;
  recommendedGifts?: RecommendedGiftItem[];
  affiliateDisclosure?: string;
  notifications: NeighborNotificationItem[];
  settings: {
    pickupLocation: string;
    pickupHours: string;
    pairedAt: string | null;
    pvzAnnouncedAt: string | null;
    telegramBotUsername: string | null;
    telegramBotEnabled: boolean;
    maxBotUsername: string | null;
    maxBotEnabled: boolean;
  };
}

export type BotPollerStatus =
  | 'unconfigured'
  | 'disabled'
  | 'starting'
  | 'polling'
  | 'conflict_409'
  | 'standby_lock'
  | 'error';

export interface BotChannelDiagnostics {
  enabled: boolean;
  pollingEnabled: boolean;
  status: BotPollerStatus;
  username: string | null;
  apiBase?: string;
  conflictCount: number;
  lastError: string | null;
  lastErrorAt: string | null;
  lastOkAt: string | null;
  lastUpdateAt: string | null;
}

export interface BotDiagnosticsSnapshot {
  pid: number;
  pollingDisabledByEnv: boolean;
  telegram: BotChannelDiagnostics;
  max: BotChannelDiagnostics;
}

export interface AdminStateResponse {
  settings: EventSettings;
  participants: Participant[];
  broadcasts: BroadcastLog[];
  offers: AffiliateOffer[];
  notificationsCount: number;
  telegramBotEnabled: boolean;
  telegramBotUsername: string | null;
  maxBotEnabled: boolean;
  maxBotUsername: string | null;
  usingDefaultPassword: boolean;
  dbEngine?: 'postgres' | 'sqlite';
  adminTelegramConfigured?: boolean;
  botDiagnostics?: BotDiagnosticsSnapshot;
}
