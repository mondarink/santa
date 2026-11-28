export type GiftStatus = 'pending' | 'ready_for_pickup' | 'picked_up' | 'issue';
export type MessengerChannel = 'telegram' | 'max';

export interface Participant {
  id: string;
  nick: string;
  building: number; // 1..7 (YARD_HOUSES)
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
  pickupCode: string | null;
  assignedRecipientId: string | null;
  giftStatus: GiftStatus;
  issueNote: string | null;
  coveredByReserveId: string | null;
  isDemo?: boolean;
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
  helpers: HelperMember[];
  checklist: ChecklistItem[];
}

export type BroadcastAudience =
  | 'all'
  | 'main'
  | 'reserve'
  | 'issues'
  | 'unlinked';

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
  totalMainParticipants: number;
  totalReserveSantas: number;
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
    pickupCode: string | null;
    giftStatus: GiftStatus;
    issueNote: string | null;
  };
  recipient: {
    nick: string;
    building: number;
    entrance: number;
    interests: string;
    wishes: string;
    pickupCode: string | null;
  } | null;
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

export interface AdminStateResponse {
  settings: EventSettings;
  participants: Participant[];
  broadcasts: BroadcastLog[];
  notificationsCount: number;
  telegramBotEnabled: boolean;
  telegramBotUsername: string | null;
  maxBotEnabled: boolean;
  maxBotUsername: string | null;
  usingDefaultPassword: boolean;
  dbEngine?: 'postgres' | 'sqlite';
}
