"use client";

import type { User } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { addDays, toDateKey } from "@/lib/date-format";
import { isSupabaseConfigured, supabase } from "@/lib/supabase/client";
import { createRepositories } from "@/lib/repositories/supabase-repositories";
import { cleanPlantName, cleanScientificName, commonNameFromScientificName } from "@/lib/plant-display";
import { RECOMMENDATION_PROMPT_VERSION, RECOMMENDATION_VERSION } from "@/lib/recommendation-version";
import { recommendationRevisionIsUnchanged, type RecommendationChangedContext, type RecommendationContextSnapshot, type RecommendationRevisionSaveResult } from "@/lib/recommendation-refresh";
import { PlantCreationError, plantCreationDiagnosticFromError, plantCreationError, type PlantCreationStage } from "@/lib/plant-save-diagnostics";
import { calculateSoilCheckCareResolution, nextSoilCheckAfterWatering } from "@/lib/soil-care";
import { baselineMilestoneType, findExistingBaselineMilestone } from "@/lib/care-baseline";
import { soilCheckActionKey } from "@/lib/care-action-idempotency";
import { compareMilestonesNewestFirst } from "@/lib/milestone-dates";
import { shouldEnableRemindersForNewPlant } from "@/lib/new-plant-reminders";
import { getNotificationSupport } from "@/lib/push-client";
import { getCachedHomeWeatherContext } from "@/lib/weather-context";
import {
  activeFollowUpsForPlant,
  classifyPlantCheckinResult,
  dueAtForFollowUp,
  latestCompletedFollowUpForPlant,
  nextFollowUpDate,
  nextReasonAfterPhotoCheck,
  isRecoveryFollowUpReason,
  reasonForAnalysis,
  reasonForMilestone
} from "@/lib/plant-follow-ups";
import { deriveRepeatedPhotoStatus } from "@/lib/plant-status-transition";
import type { HomeContext, PhotoType, Plant, PlantAnalysisRecord, PlantCareEvent, PlantFollowUp, PlantFollowUpReason, PlantHypothesis, PlantHypothesisResolution, PlantHypothesisStatus, PlantMilestone, PlantPhoto, PlantRecommendationRevision, Room, SoilCheckResult } from "@/types/plant";
import type { LegacyRoomImportGroup } from "@/lib/home-room-context";

type PlantState = {
  plants: Plant[];
  photos: PlantPhoto[];
  careEvents: PlantCareEvent[];
  milestones: PlantMilestone[];
  followUps: PlantFollowUp[];
  analyses: PlantAnalysisRecord[];
  recommendationRevisions: PlantRecommendationRevision[];
  hypothesisResolutions: PlantHypothesisResolution[];
  homes: HomeContext[];
  rooms: Room[];
  secondaryDataReady: boolean;
  secondaryDataStatus: "idle" | "loading" | "ready" | "partial_error";
  secondaryLoadState: SecondaryLoadState;
};

type StoreStatus = "loading" | "ready" | "error" | "unauthenticated";

type SecondarySourceState = {
  attempted: boolean;
  loadedCount: number;
  errorCode?: string;
  errorMessage?: string;
};

export type SecondaryLoadState = {
  startedAt?: string;
  completedAt?: string;
  authReady: boolean;
  userIdPresent: boolean;
  analyses: SecondarySourceState;
  milestones: SecondarySourceState;
  careEvents: SecondarySourceState;
  followUps: SecondarySourceState;
  recommendationRevisions: SecondarySourceState;
  hypothesisResolutions: SecondarySourceState;
};

type AddPlantInput = {
  homeName?: string;
  homeId?: string;
  speciesName: string;
  scientificName?: string;
  roomKey?: Plant["roomKey"];
  roomId?: string;
  positionInRoom?: Plant["positionInRoom"];
  coverPhotoUrl?: string;
  notes?: string;
  lastWateredAt?: string;
  photos?: { url: string; storageId?: string; type: PhotoType; isCover?: boolean; debugId?: string }[];
  analysis?: {
    detectedSpecies?: string | null;
    confidence?: number | null;
    condition?: Plant["status"];
    nextAction?: Plant["nextAction"];
    nextCheckInDays?: number | null;
    summary?: { en?: string | null; ru?: string | null };
    recommendations?: unknown;
    rawResult?: unknown;
    model?: string | null;
  };
};

export type CompleteSoilCheckResult = {
  reused: boolean;
  milestone?: PlantMilestone;
  latestSoilResult: SoilCheckResult;
  checkedAt: string;
  nextCheckAt: string | null;
  taskState: {
    status: Plant["status"];
    nextAction: Plant["nextAction"];
    careScheduleStatus: Plant["careScheduleStatus"];
  };
};

function analysisWithUserSpeciesConfirmation(
  analysis: PlantAnalysisRecord,
  confirmation: { commonName?: string | null; scientificName?: string | null } | null
): PlantAnalysisRecord {
  const rawResult = analysis.rawResult ?? {};
  const speciesIdentification =
    rawResult.speciesIdentification && typeof rawResult.speciesIdentification === "object"
      ? rawResult.speciesIdentification
      : undefined;
  const commonName = cleanPlantName(confirmation?.commonName);
  const scientificName = cleanScientificName(confirmation?.scientificName);
  const userConfirmation =
    commonName || scientificName
      ? {
          commonName: commonName || null,
          scientificName: scientificName || null,
          confirmedAt: new Date().toISOString(),
          source: "manual" as const
        }
      : null;

  return {
    ...analysis,
    rawResult: {
      ...rawResult,
      speciesIdentification: {
        ...(speciesIdentification ?? {
          status: "learning" as const,
          currentLabel: null,
          confidence: null,
          candidates: [],
          evidence: [],
          source: "analysis" as const
        }),
        userConfirmation,
        updatedAt: new Date().toISOString(),
        source: userConfirmation ? "combined" : speciesIdentification?.source ?? "analysis"
      }
    }
  };
}

type PlantStoreValue = PlantState & {
  status: StoreStatus;
  error: string | null;
  userId: string | null;
  userEmail: string | null;
  retry: () => Promise<void>;
  signOut: () => Promise<void>;
  getPlant: (id: string) => Plant | undefined;
  getPlantPhotos: (plantId: string) => PlantPhoto[];
  getCoverPhoto: (plantId: string) => PlantPhoto | undefined;
  getPlantCareEvents: (plantId: string) => PlantCareEvent[];
  getPlantMilestones: (plantId: string) => PlantMilestone[];
  getPlantFollowUps: (plantId: string) => PlantFollowUp[];
  getAllPlantFollowUps: (plantId: string) => PlantFollowUp[];
  getLatestCompletedFollowUp: (plantId: string) => PlantFollowUp | undefined;
  getPlantAnalysis: (plantId: string) => PlantAnalysisRecord | undefined;
  getPlantAnalyses: (plantId: string) => PlantAnalysisRecord[];
  getCurrentRecommendationRevision: (plantId: string) => PlantRecommendationRevision | undefined;
  getPlantHypothesisResolutions: (plantId: string) => PlantHypothesisResolution[];
  ensureFullPhotoUrl: (photoId: string) => Promise<string | undefined>;
  addPlant: (input: AddPlantInput) => Promise<string>;
  updatePlant: (plantId: string, input: { homeId?: string; homeName?: string; speciesName?: string; scientificName?: string; roomKey?: Plant["roomKey"]; roomId?: Plant["roomId"]; positionInRoom?: Plant["positionInRoom"]; notes?: string }) => Promise<void>;
  addHome: (input: Omit<HomeContext, "id" | "createdAt">) => Promise<HomeContext>;
  createFirstHomeWithLegacyImport: (input: Omit<HomeContext, "id" | "createdAt">, roomImports: LegacyRoomImportGroup[]) => Promise<string>;
  importLegacyPlantsToHome: (homeId: string, roomImports: LegacyRoomImportGroup[]) => Promise<string>;
  updateHome: (homeId: string, input: Partial<Omit<HomeContext, "id" | "createdAt">>) => Promise<HomeContext>;
  deleteHome: (homeId: string) => Promise<void>;
  addRoom: (name: string, input?: Partial<Omit<Room, "id" | "name" | "isCustom" | "createdAt">>) => Promise<Room>;
  updateRoom: (roomId: string, input: Partial<Omit<Room, "id" | "isCustom" | "createdAt">>) => Promise<Room>;
  deleteRoom: (roomId: string, replacementRoomKey?: Plant["roomKey"]) => Promise<void>;
  roomExists: (name: string) => boolean;
  addPlantPhoto: (plantId: string, input: { url: string; storageId?: string; type: PhotoType; isCover?: boolean; debugId?: string }) => Promise<PlantPhoto | undefined>;
  addPlantPhotos: (plantId: string, inputs: { url: string; storageId?: string; type: PhotoType; isCover?: boolean; debugId?: string }[]) => Promise<PlantPhoto[]>;
  setCoverPhoto: (plantId: string, photoId: string) => Promise<void>;
  updatePhotoType: (photoId: string, type: PhotoType) => Promise<void>;
  deletePlantPhoto: (plantId: string, photoId: string) => Promise<"deleted" | "only-photo">;
  addMilestone: (
    plantId: string,
    input: { type: PlantMilestone["type"]; eventDate: string; note?: string; photoId?: string }
  ) => Promise<PlantMilestone>;
  updateMilestone: (
    milestoneId: string,
    input: { type: PlantMilestone["type"]; eventDate?: string | null; note?: string; photoId?: string }
  ) => Promise<void>;
  deleteMilestone: (milestoneId: string) => Promise<void>;
  waterPlant: (plantId: string) => Promise<void>;
  completeSoilCheck: (plantId: string, result: SoilCheckResult, note?: string, actionSessionId?: string) => Promise<CompleteSoilCheckResult>;
  recordSoilChecked: (plantId: string, result: SoilCheckResult, note?: string, actionSessionId?: string) => Promise<CompleteSoilCheckResult>;
  saveBaselineHistory: (plantId: string, input: { kind: "watering" | "repotting"; eventDate?: string; unknown?: boolean }) => Promise<void>;
  savePlantAnalysis: (
    plantId: string,
    input: {
      sourcePhotoIds: string[];
      detectedSpecies?: string | null;
      confidence?: number | null;
      condition?: Plant["status"];
      nextAction?: Plant["nextAction"];
      nextCheckInDays?: number | null;
      summary?: { en?: string | null; ru?: string | null };
      recommendations?: unknown;
      rawResult?: unknown;
      model?: string | null;
      analysisMode?: string | null;
    }
  ) => Promise<PlantAnalysisRecord>;
  completePhotoFollowUp: (plantId: string, followUpId: string, savedPhotos: PlantPhoto[], rawAnalysis: unknown) => Promise<PlantFollowUp>;
  saveRecommendationRevision: (
    plantId: string,
    input: {
      analysisId: string;
      recommendations: PlantAnalysisRecord["recommendations"];
      structuredResult?: PlantAnalysisRecord["rawResult"];
      reasonType?: PlantRecommendationRevision["reasonType"];
      reasonText?: string;
      changedContext?: RecommendationChangedContext;
      contextSnapshot: RecommendationContextSnapshot;
      promptVersion?: string;
      recommendationVersion?: number;
      modelVersion?: string;
      impactLevel?: PlantRecommendationRevision["impactLevel"];
      changeSummary?: PlantRecommendationRevision["changeSummary"];
    }
  ) => Promise<RecommendationRevisionSaveResult>;
  resolvePlantHypothesis: (plantId: string, hypothesis: PlantHypothesis, status: PlantHypothesisStatus, userResult: string) => Promise<void>;
  updatePlantNotification: (plantId: string, enabled: boolean) => Promise<void>;
  updatePlantNextCheck: (plantId: string, nextCheckAt?: string) => Promise<void>;
  deletePlant: (plantId: string) => Promise<void>;
};

type Repositories = Awaited<ReturnType<typeof createRepositories>>;

const PlantStoreContext = createContext<PlantStoreValue | null>(null);

const emptyState: PlantState = {
  plants: [],
  photos: [],
  careEvents: [],
  milestones: [],
  followUps: [],
  analyses: [],
  recommendationRevisions: [],
  hypothesisResolutions: [],
  homes: [],
  rooms: [],
  secondaryDataReady: false,
  secondaryDataStatus: "idle",
  secondaryLoadState: emptySecondaryLoadState(false, false)
};

function emptySecondarySourceState(): SecondarySourceState {
  return { attempted: false, loadedCount: 0 };
}

function emptySecondaryLoadState(authReady: boolean, userIdPresent: boolean): SecondaryLoadState {
  return {
    authReady,
    userIdPresent,
    analyses: emptySecondarySourceState(),
    milestones: emptySecondarySourceState(),
    careEvents: emptySecondarySourceState(),
    followUps: emptySecondarySourceState(),
    recommendationRevisions: emptySecondarySourceState(),
    hypothesisResolutions: emptySecondarySourceState()
  };
}

function errorCode(error: unknown) {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return undefined;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown error";
}

async function loadSecondarySource<T>(task: () => Promise<T[]>): Promise<{ data: T[]; state: SecondarySourceState }> {
  try {
    const data = await task();
    return { data, state: { attempted: true, loadedCount: data.length } };
  } catch (error) {
    return {
      data: [],
      state: {
        attempted: true,
        loadedCount: 0,
        errorCode: errorCode(error),
        errorMessage: errorMessage(error)
      }
    };
  }
}

function builtInRoomExists(name: string) {
  const normalized = name.trim().toLocaleLowerCase();
  return ["living room", "bedroom", "kitchen", "bathroom", "office", "balcony", "гостиная", "спальня", "кухня", "ванная", "кабинет", "балкон"].includes(
    normalized
  );
}

function resolveWithTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T) {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => window.setTimeout(() => resolve(fallback), timeoutMs))
  ]);
}

function localizedResultSummary(value: PlantFollowUp["summary"], locale: "en" | "ru") {
  return locale === "ru" ? value?.ru ?? value?.en ?? null : value?.en ?? value?.ru ?? null;
}

export function PlantStoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PlantState>(emptyState);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const [status, setStatus] = useState<StoreStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [repositories, setRepositories] = useState<Repositories | null>(null);
  const attemptedLegacyClaimForUser = useRef<string | null>(null);
  const soilCheckInFlightRef = useRef(new Map<string, Promise<CompleteSoilCheckResult>>());
  const completedSoilCheckKeysRef = useRef(new Set<string>());

  const resetToUnauthenticated = useCallback(() => {
    setState(emptyState);
    setUser(null);
    setRepositories(null);
    setStatus("unauthenticated");
    setError(null);
  }, []);

  const loadData = useCallback(async (nextRepositories: Repositories) => {
    console.info("ownership_query_user_id", { userId: nextRepositories.userId });
    const [plants, photos, homes, rooms] = await Promise.all([
      nextRepositories.plants.listPlants(),
      nextRepositories.photos.listPhotos(),
      nextRepositories.homes.listHomes(),
      nextRepositories.rooms.listRooms()
    ]);
    console.info("plants_loaded_count", { count: plants.length, userId: nextRepositories.userId });
    if (!plants.length) {
      console.info("recovery_required", { reason: "no_plants_for_current_identity", userId: nextRepositories.userId });
      if (attemptedLegacyClaimForUser.current !== nextRepositories.userId && supabase) {
        attemptedLegacyClaimForUser.current = nextRepositories.userId;
        void supabase.auth.getSession().then(async ({ data }) => {
          const token = data.session?.access_token;
          if (!token) return;
          const response = await fetch("/api/recovery/claim-legacy", {
            method: "POST",
            headers: { authorization: `Bearer ${token}` }
          });
          if (response.ok) {
            console.info("legacy_account_claim_completed", { userId: nextRepositories.userId });
            await loadData(nextRepositories);
          }
        }).catch((claimError) => {
          console.info("legacy_account_claim_skipped", {
            userId: nextRepositories.userId,
            message: claimError instanceof Error ? claimError.message : "Unknown error"
          });
        });
      }
    }

    const startedAt = new Date().toISOString();
    setState((current) => ({
      ...current,
      plants,
      photos,
      homes,
      rooms,
      secondaryDataReady: false,
      secondaryDataStatus: "loading",
      secondaryLoadState: {
        ...emptySecondaryLoadState(true, Boolean(nextRepositories.userId)),
        startedAt
      }
    }));

    void Promise.all([
      loadSecondarySource(() => nextRepositories.milestones.listMilestones()),
      loadSecondarySource(() => nextRepositories.followUps.listFollowUps()),
      loadSecondarySource(() => nextRepositories.careEvents.listCareEvents()),
      loadSecondarySource(() => nextRepositories.analyses.listAnalyses()),
      loadSecondarySource(() => nextRepositories.recommendationRevisions.listRevisions()),
      loadSecondarySource(() => nextRepositories.hypothesisResolutions.listResolutions())
    ]).then(([milestonesResult, followUpsResult, careEventsResult, analysesResult, recommendationRevisionsResult, hypothesisResolutionsResult]) => {
      const completedAt = new Date().toISOString();
      const secondaryLoadState: SecondaryLoadState = {
        startedAt,
        completedAt,
        authReady: true,
        userIdPresent: Boolean(nextRepositories.userId),
        analyses: analysesResult.state,
        milestones: milestonesResult.state,
        careEvents: careEventsResult.state,
        followUps: followUpsResult.state,
        recommendationRevisions: recommendationRevisionsResult.state,
        hypothesisResolutions: hypothesisResolutionsResult.state
      };
      const hasErrors = [
        milestonesResult.state,
        followUpsResult.state,
        careEventsResult.state,
        analysesResult.state,
        recommendationRevisionsResult.state,
        hypothesisResolutionsResult.state
      ].some((source) => source.errorMessage);

      console.info("secondary_plant_data_loaded", {
        userIdSuffix: nextRepositories.userId.slice(-6),
        status: hasErrors ? "partial_error" : "ready",
        milestones: milestonesResult.state,
        followUps: followUpsResult.state,
        careEvents: careEventsResult.state,
        analyses: analysesResult.state,
        recommendationRevisions: recommendationRevisionsResult.state,
        hypothesisResolutions: hypothesisResolutionsResult.state
      });

      setState((current) => ({
        ...current,
        milestones: milestonesResult.state.errorMessage ? current.milestones : milestonesResult.data,
        followUps: followUpsResult.state.errorMessage ? current.followUps : followUpsResult.data,
        careEvents: careEventsResult.state.errorMessage ? current.careEvents : careEventsResult.data,
        analyses: analysesResult.state.errorMessage ? current.analyses : analysesResult.data,
        recommendationRevisions: recommendationRevisionsResult.state.errorMessage ? current.recommendationRevisions : recommendationRevisionsResult.data,
        hypothesisResolutions: hypothesisResolutionsResult.state.errorMessage ? current.hypothesisResolutions : hypothesisResolutionsResult.data,
        secondaryDataReady: true,
        secondaryDataStatus: hasErrors ? "partial_error" : "ready",
        secondaryLoadState
      }));
    });
  }, []);

  const bootstrap = useCallback(async () => {
    setStatus("loading");
    setError(null);

    try {
      if (!isSupabaseConfigured || !supabase) {
        throw new Error("Supabase is not configured.");
      }

      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        throw sessionError;
      }

      const nextUser = sessionData.session?.user ?? null;
      console.info("existing_session_found", { found: Boolean(nextUser) });
      if (!nextUser) {
        resetToUnauthenticated();
        return;
      }

      if ((nextUser as User & { is_anonymous?: boolean }).is_anonymous) {
        window.localStorage.setItem("my-plants-legacy-anonymous-user-id", nextUser.id);
        await supabase.auth.signOut();
        console.info("identity_source", { source: "legacy_anonymous_session_blocked", userId: nextUser.id });
        resetToUnauthenticated();
        return;
      }
      console.info("identity_source", { source: "email_supabase_session", userId: nextUser.id });

      await Promise.all([
        supabase.from("profiles").upsert({ id: nextUser.id }, { onConflict: "id" }),
        supabase.from("user_settings").upsert({ user_id: nextUser.id }, { onConflict: "user_id" })
      ]);

      const nextRepositories = await createRepositories(supabase, nextUser);
      setUser(nextUser);
      setRepositories(nextRepositories);
      await loadData(nextRepositories);
      setStatus("ready");
    } catch (nextError) {
      setState(emptyState);
      setStatus("error");
      setError(nextError instanceof Error ? nextError.message : "Unknown error");
    }
  }, [loadData, resetToUnauthenticated]);

  useEffect(() => {
    void bootstrap();
    if (!supabase) {
      return;
    }

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUser = session?.user ?? null;
      const isAnonymous = Boolean(nextUser && (nextUser as User & { is_anonymous?: boolean }).is_anonymous);
      console.info("auth_state_changed", {
        event,
        signedIn: Boolean(nextUser && !isAnonymous),
        userIdSuffix: nextUser?.id.slice(-6) ?? null
      });

      if (nextUser && !isAnonymous) {
        void bootstrap();
      } else if (event === "SIGNED_OUT" || isAnonymous) {
        resetToUnauthenticated();
      }
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }, [bootstrap, resetToUnauthenticated]);

  const signOut = useCallback(async () => {
    if (!supabase) {
      resetToUnauthenticated();
      return;
    }

    await supabase.auth.signOut();
    resetToUnauthenticated();
  }, [resetToUnauthenticated]);

  const getPlant = useCallback((id: string) => state.plants.find((plant) => plant.id === id), [state.plants]);

  const getPlantPhotos = useCallback(
    (plantId: string) =>
      state.photos
        .filter((photo) => photo.plantId === plantId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [state.photos]
  );

  const getCoverPhoto = useCallback(
    (plantId: string) => state.photos.find((photo) => photo.plantId === plantId && photo.isCover) ?? getPlantPhotos(plantId)[0],
    [getPlantPhotos, state.photos]
  );

  const getPlantCareEvents = useCallback(
    (plantId: string) =>
      state.careEvents
        .filter((event) => event.plantId === plantId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [state.careEvents]
  );

  const getPlantMilestones = useCallback(
    (plantId: string) =>
      state.milestones
        .filter((milestone) => milestone.plantId === plantId)
        .sort(compareMilestonesNewestFirst),
    [state.milestones]
  );

  const getPlantFollowUps = useCallback(
    (plantId: string) => activeFollowUpsForPlant(state.followUps, plantId),
    [state.followUps]
  );

  const getAllPlantFollowUps = useCallback(
    (plantId: string) => state.followUps.filter((followUp) => followUp.plantId === plantId),
    [state.followUps]
  );

  const getLatestCompletedFollowUp = useCallback(
    (plantId: string) => latestCompletedFollowUpForPlant(state.followUps, plantId),
    [state.followUps]
  );

  const getPlantAnalysis = useCallback(
    (plantId: string) => state.analyses.find((analysis) => analysis.plantId === plantId),
    [state.analyses]
  );

  const getPlantAnalyses = useCallback(
    (plantId: string) => state.analyses.filter((analysis) => analysis.plantId === plantId),
    [state.analyses]
  );

  const getCurrentRecommendationRevision = useCallback(
    (plantId: string) =>
      state.recommendationRevisions.find((revision) => revision.plantId === plantId && revision.isCurrent) ??
      state.recommendationRevisions.find((revision) => revision.plantId === plantId),
    [state.recommendationRevisions]
  );

  const getPlantHypothesisResolutions = useCallback(
    (plantId: string) => state.hypothesisResolutions.filter((resolution) => resolution.plantId === plantId),
    [state.hypothesisResolutions]
  );

  // Keep the resolver stable when a signed URL is saved into the photo collection.
  const ensureFullPhotoUrl = useCallback(
    async (photoId: string) => {
      const photo = latestStateRef.current.photos.find((item) => item.id === photoId);
      if (!repositories || !photo?.storagePath) {
        return photo?.url;
      }

      const fullUrl = await repositories.photos.getFullPhotoUrl(photo.storagePath);
      if (!fullUrl) {
        return photo.url;
      }

      setState((current) => {
        const existing = current.photos.find((item) => item.id === photoId);
        if (!existing || existing.storagePath !== photo.storagePath || existing.url === fullUrl) return current;
        return { ...current, photos: current.photos.map((item) => item.id === photoId ? { ...item, url: fullUrl } : item) };
      });
      return fullUrl;
    },
    [repositories]
  );

  const roomExists = useCallback(
    (name: string) => builtInRoomExists(name) || state.rooms.some((room) => room.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase()),
    [state.rooms]
  );

  const addHome = useCallback(
    async (input: Omit<HomeContext, "id" | "createdAt">) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const home = await repositories.homes.createHome(input);
      setState((current) => ({ ...current, homes: [...current.homes, home] }));
      return home;
    },
    [repositories]
  );

  const createFirstHomeWithLegacyImport = useCallback(
    async (input: Omit<HomeContext, "id" | "createdAt">, roomImports: LegacyRoomImportGroup[]) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const homeId = await repositories.homes.createFirstHomeWithLegacyImport(
        input,
        roomImports.map((room) => ({ legacyKey: room.legacyKey, name: room.name, include: room.include, plantIds: room.plantIds }))
      );
      const [plants, homes, rooms] = await Promise.all([
        repositories.plants.listPlants(),
        repositories.homes.listHomes(),
        repositories.rooms.listRooms()
      ]);
      setState((current) => ({ ...current, plants, homes, rooms }));
      return homeId;
    },
    [repositories]
  );

  const importLegacyPlantsToHome = useCallback(
    async (homeId: string, roomImports: LegacyRoomImportGroup[]) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const importedHomeId = await repositories.homes.importLegacyPlantsToHome(
        homeId,
        roomImports.map((room) => ({ legacyKey: room.legacyKey, name: room.name, include: room.include, plantIds: room.plantIds }))
      );
      const [plants, homes, rooms] = await Promise.all([
        repositories.plants.listPlants(),
        repositories.homes.listHomes(),
        repositories.rooms.listRooms()
      ]);
      setState((current) => ({ ...current, plants, homes, rooms }));
      return importedHomeId;
    },
    [repositories]
  );

  const updateHome = useCallback(
    async (homeId: string, input: Partial<Omit<HomeContext, "id" | "createdAt">>) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const home = await repositories.homes.updateHome(homeId, input);
      setState((current) => ({ ...current, homes: current.homes.map((item) => (item.id === home.id ? home : item)) }));
      return home;
    },
    [repositories]
  );

  const deleteHome = useCallback(
    async (homeId: string) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      await repositories.homes.deleteHome(homeId);
      setState((current) => ({
        ...current,
        homes: current.homes.filter((home) => home.id !== homeId),
        rooms: current.rooms.filter((room) => room.homeId !== homeId),
        plants: current.plants.map((plant) =>
          plant.homeId === homeId ? { ...plant, homeId: undefined, roomId: undefined, roomKey: undefined, positionInRoom: undefined } : plant
        )
      }));
    },
    [repositories]
  );

  const addRoom = useCallback(
    async (name: string, input?: Partial<Omit<Room, "id" | "name" | "isCustom" | "createdAt">>) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const trimmedName = name.trim();
      const existingRoom = state.rooms.find(
        (room) =>
          room.name.trim().toLocaleLowerCase() === trimmedName.toLocaleLowerCase() &&
          (input?.homeId ? room.homeId === input.homeId : true)
      );
      if (existingRoom) {
        return existingRoom;
      }

      const room = await repositories.rooms.addRoom(trimmedName, input);
      setState((current) => {
        const currentRoom = current.rooms.find((item) => item.id === room.id || item.name.trim().toLocaleLowerCase() === room.name.trim().toLocaleLowerCase());
        if (currentRoom) {
          return current;
        }
        return { ...current, rooms: [...current.rooms, room] };
      });
      return room;
    },
    [repositories, state.rooms]
  );

  const updateRoom = useCallback(
    async (roomId: string, input: Partial<Omit<Room, "id" | "isCustom" | "createdAt">>) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const room = await repositories.rooms.updateRoom(roomId, input);
      setState((current) => ({
        ...current,
        rooms: current.rooms.map((item) => (item.id === room.id ? room : item)),
        plants: current.plants.map((plant) => {
          if (plant.roomId !== room.id && plant.roomKey !== room.id) {
            return plant;
          }
          if (room.homeId && plant.homeId && room.homeId !== plant.homeId) {
            return { ...plant, roomId: undefined, roomKey: undefined, positionInRoom: undefined };
          }
          return plant;
        })
      }));
      return room;
    },
    [repositories]
  );

  const deleteRoom = useCallback(
    async (roomId: string, replacementRoomKey?: Plant["roomKey"]) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      await repositories.rooms.deleteRoom(roomId, replacementRoomKey);
      setState((current) => ({
        ...current,
        rooms: current.rooms.filter((room) => room.id !== roomId),
        plants: current.plants.map((plant) =>
          plant.roomKey === roomId || plant.roomId === roomId
            ? { ...plant, roomId: replacementRoomKey?.startsWith("rooms.") ? undefined : replacementRoomKey, roomKey: replacementRoomKey, positionInRoom: undefined }
            : plant
        )
      }));
    },
    [repositories]
  );

  const scheduleFollowUp = useCallback(
    async (
      plantId: string,
      reason: PlantFollowUpReason,
      input?: { sourceEventId?: string | null; sourceMilestoneId?: string | null; fromDate?: string | Date }
    ) => {
      if (!repositories) {
        return null;
      }

      let followUp: PlantFollowUp;
      try {
        followUp = await repositories.followUps.scheduleFollowUp(plantId, {
        reason,
        taskType: "add_photo",
        dueAt: dueAtForFollowUp(reason, input?.fromDate),
          sourceEventId: input?.sourceEventId ?? null,
          sourceMilestoneId: input?.sourceMilestoneId ?? null
        });
      } catch (error) {
        console.info("plant_follow_up_schedule_failed", {
          plantId,
          reason,
          message: error instanceof Error ? error.message : "Unknown error"
        });
        return null;
      }

      setState((current) => ({
        ...current,
        followUps: [followUp, ...current.followUps.filter((item) => item.id !== followUp.id)]
      }));

      return followUp;
    },
    [repositories]
  );

  const addPlantPhotos = useCallback(
    async (plantId: string, inputs: { url: string; storageId?: string; type: PhotoType; isCover?: boolean; debugId?: string }[]) => {
      if (!repositories || !inputs.length) {
        return [];
      }

      const hasExistingPhotos = state.photos.some((photo) => photo.plantId === plantId);
      const photos = await repositories.photos.addPhotos(plantId, inputs, hasExistingPhotos);
      const shouldAssignCover = photos.some((photo) => photo.isCover);
      const shouldResolvePhotoRecommendation = photos.length > 0 && state.plants.some((plant) => plant.id === plantId && plant.nextAction === "take_photo");
      if (shouldResolvePhotoRecommendation) {
        const plant = state.plants.find((item) => item.id === plantId);
        await repositories.analyses.resolveLatestActiveRecommendation(plantId, { action: "photo_added", result: "photo_added" });
        await repositories.plants.updateRecommendationState(plantId, {
          status: plant?.status ?? "unknown",
          nextAction: null,
          nextCheckAt: plant?.nextCheckAt ?? null,
          careScheduleStatus: plant?.careScheduleStatus
        });
      }

      setState((current) => ({
        ...current,
        plants: current.plants.map((plant) =>
          shouldResolvePhotoRecommendation && plant.id === plantId
            ? {
                ...plant,
                status: plant.status,
                nextAction: null,
                nextCheckAt: plant.nextCheckAt
              }
            : plant
        ),
        photos: [
          ...photos,
          ...current.photos.map((photo) => (shouldAssignCover && photo.plantId === plantId ? { ...photo, isCover: false } : photo))
        ]
      }));

      return photos;
    },
    [repositories, state.photos, state.plants]
  );

  const addPlant = useCallback(
    async (input: AddPlantInput) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const reminderStartDate = input.lastWateredAt ? new Date(`${input.lastWateredAt}T12:00:00`) : new Date();
      const nextCheckAt =
        input.analysis?.nextCheckInDays != null
          ? toDateKey(addDays(reminderStartDate, input.analysis.nextCheckInDays))
          : input.lastWateredAt
            ? toDateKey(addDays(reminderStartDate, 4))
            : undefined;
      let plant: Plant;
      try {
        plant = await repositories.plants.createPlant({
          homeId: input.homeId,
          homeName: input.homeName,
          speciesName: input.speciesName,
          scientificName: input.scientificName,
          roomKey: input.roomKey,
          roomId: input.roomId,
          positionInRoom: input.positionInRoom,
          notes: input.notes,
          status: input.analysis?.condition ?? "unknown",
          nextAction: input.analysis?.nextAction ?? null,
          lastWateredAt: input.lastWateredAt,
          nextCheckAt,
          careScheduleStatus: input.lastWateredAt ? "active" : "needs_first_check",
          notificationEnabled: false
        });
      } catch (error) {
        throw plantCreationError(error, { stage: "create_plant" });
      }

      const runPostCreateStage = async <T,>(stage: PlantCreationStage, task: () => Promise<T>) => {
        try {
          return await task();
        } catch (error) {
          throw plantCreationError(error, { stage, plantId: plant.id });
        }
      };

      let photos: PlantPhoto[] = [];
      let scheduledFollowUps: PlantFollowUp[] = [];
      let postCreateStage: PlantCreationStage = "read_temporary_blob";
      try {
        photos = await repositories.photos.addPhotos(plant.id, input.photos ?? [], false);
        if (process.env.NODE_ENV !== "production") {
          const coverPhoto = photos.find((photo) => photo.isCover);
          console.info("plant_photos_attached", {
            plantId: plant.id,
            returnedPhotoCount: photos.length,
            selectedCoverId: coverPhoto?.id ?? null,
            finalSavedCoverUrl: coverPhoto?.thumbnailUrl ?? coverPhoto?.url ?? null
          });
        }
        postCreateStage = "create_milestone";
        const milestone = await runPostCreateStage("create_milestone", () => repositories.milestones.addMilestone(plant.id, {
          type: "plant_added",
          eventDate: toDateKey(new Date())
        }));
        postCreateStage = "create_watering_event";
        const lastWateredAt = input.lastWateredAt;
        const wateringMilestone = lastWateredAt
          ? await runPostCreateStage("create_watering_event", () => repositories.milestones.addMilestone(plant.id, {
              type: "watered",
              eventDate: lastWateredAt
            }))
          : null;
        if (lastWateredAt) {
          postCreateStage = "create_watering_event";
          await runPostCreateStage("create_watering_event", () => repositories.careEvents.addCareEvent(plant.id, { type: "watered", eventDate: lastWateredAt }));
        }

        const analysis = input.analysis;
        if (analysis) {
          postCreateStage = "save_analysis";
          await runPostCreateStage("save_analysis", () => repositories.analyses.addAnalysis({
            plantId: plant.id,
            sourcePhotoIds: photos.map((photo) => photo.id),
            detectedSpecies: analysis.detectedSpecies,
            confidence: analysis.confidence,
            condition: analysis.condition,
            nextAction: analysis.nextAction,
            summaryEn: analysis.summary?.en,
            summaryRu: analysis.summary?.ru,
            recommendations: analysis.recommendations,
            rawResult: analysis.rawResult,
            model: analysis.model
          }));
          const followUpReason = reasonForAnalysis(plant, analysis.rawResult);
          if (followUpReason) {
            try {
              const followUp = await repositories.followUps.scheduleFollowUp(plant.id, {
            reason: followUpReason,
            taskType: "add_photo",
            dueAt: dueAtForFollowUp(followUpReason)
              });
              scheduledFollowUps = [followUp];
            } catch (followUpError) {
              console.info("plant_follow_up_schedule_failed", {
                plantId: plant.id,
                reason: followUpReason,
                message: followUpError instanceof Error ? followUpError.message : "Unknown error"
              });
            }
          }
        }

        const analysisRecord: PlantAnalysisRecord | null = input.analysis
          ? {
              id: `${plant.id}-analysis-${Date.now()}`,
              plantId: plant.id,
              condition: input.analysis.condition ?? "unknown",
              nextAction: input.analysis.nextAction ?? null,
              summary: input.analysis.summary,
              recommendations: Array.isArray(input.analysis.recommendations)
                ? (input.analysis.recommendations as PlantAnalysisRecord["recommendations"])
                : [],
              rawResult: input.analysis.rawResult as PlantAnalysisRecord["rawResult"],
              model: input.analysis.model ?? undefined,
              createdAt: toDateKey(new Date())
            }
          : null;

        setState((current) => ({
          ...current,
          plants: [plant, ...current.plants],
          photos: [...photos, ...current.photos],
          milestones: [milestone, ...(wateringMilestone ? [wateringMilestone] : []), ...current.milestones],
          followUps: [...scheduledFollowUps, ...current.followUps.filter((item) => !scheduledFollowUps.some((followUp) => followUp.id === item.id))],
          analyses: [...(analysisRecord ? [analysisRecord] : []), ...current.analyses],
          hypothesisResolutions: current.hypothesisResolutions,
          careEvents: [
            ...(input.lastWateredAt
              ? [{ id: `${plant.id}-watered-${Date.now()}`, plantId: plant.id, type: "watered" as const, createdAt: input.lastWateredAt }]
              : []),
            ...current.careEvents
          ]
        }));

        void resolveWithTimeout(
          getNotificationSupport()
            .then((support) =>
              shouldEnableRemindersForNewPlant(support.state, {
                careNotificationsEnabled: support.careNotificationsEnabled
              })
            )
            .catch((reminderError) => {
              console.info("new_plant_reminder_default_check_failed", {
                plantId: plant.id,
                message: reminderError instanceof Error ? reminderError.message : "Unknown error"
              });
              return false;
            }),
          1200,
          false
        ).then(async (shouldEnablePlantReminders) => {
          if (!shouldEnablePlantReminders) {
            return;
          }

          try {
            await repositories.plants.updateRecommendationState(plant.id, {
              status: plant.status,
              nextAction: plant.nextAction ?? null,
              nextCheckAt: plant.nextCheckAt ?? null,
              notificationEnabled: true
            });
            setState((current) => ({
              ...current,
              plants: current.plants.map((item) => (item.id === plant.id ? { ...item, notificationEnabled: true } : item))
            }));
            console.info("new_plant_reminders_enabled", { plantId: plant.id });
          } catch (reminderError) {
            console.info("new_plant_reminders_enable_failed", {
              plantId: plant.id,
              message: reminderError instanceof Error ? reminderError.message : "Unknown error"
            });
          }
        });

        return plant.id;
      } catch (error) {
        let diagnostic = plantCreationDiagnosticFromError(error, {
          stage: postCreateStage,
          plantId: plant.id
        });
        const storagePaths = photos.map((photo) => photo.storagePath).filter(Boolean) as string[];
        try {
          await repositories.plants.deletePlant(plant.id, storagePaths);
          diagnostic = {
            ...diagnostic,
            rollbackResult: `plant_deleted storage_paths=${storagePaths.length}`
          };
          console.warn("plant_creation_rollback_completed", {
            stage: "plant_create_rollback",
            failedStage: postCreateStage,
            plantId: plant.id,
            storagePathCount: storagePaths.length
          });
        } catch (rollbackError) {
          diagnostic = {
            ...diagnostic,
            rollbackResult: rollbackError instanceof Error ? `rollback_failed: ${rollbackError.message}` : "rollback_failed"
          };
          console.error("plant_creation_rollback_failed", {
            stage: "plant_create_rollback",
            failedStage: postCreateStage,
            plantId: plant.id,
            message: rollbackError instanceof Error ? rollbackError.message : "Unknown rollback error"
          });
        }
        console.error("plant_creation_failed_after_plant_row", {
          ...diagnostic,
          plantId: plant.id,
          selectedPhotoCount: input.photos?.length ?? 0
        });
        throw new PlantCreationError(diagnostic, error);
      }
    },
    [repositories]
  );

  const updatePlant = useCallback(
    async (plantId: string, input: { homeId?: string; homeName?: string; speciesName?: string; scientificName?: string; roomKey?: Plant["roomKey"]; roomId?: Plant["roomId"]; positionInRoom?: Plant["positionInRoom"]; notes?: string }) => {
      const existingPlant = state.plants.find((plant) => plant.id === plantId);
      const speciesNameWasEdited = input.speciesName !== undefined && cleanPlantName(input.speciesName) !== cleanPlantName(existingPlant?.speciesName);
      const scientificNameWasEdited = input.scientificName !== undefined && cleanScientificName(input.scientificName) !== cleanScientificName(existingPlant?.scientificName);
      const shouldUpdateUserSpeciesConfirmation = Boolean(existingPlant && (speciesNameWasEdited || scientificNameWasEdited));
      await repositories?.plants.updatePlant(plantId, input);
      if (shouldUpdateUserSpeciesConfirmation) {
        await repositories?.analyses.updateLatestSpeciesConfirmation(plantId, {
          commonName: input.speciesName ?? existingPlant?.speciesName ?? null,
          scientificName: input.scientificName ?? existingPlant?.scientificName ?? null
        });
      }
      setState((current) => ({
        ...current,
        plants: current.plants.map((plant) =>
          plant.id === plantId
            ? {
                ...plant,
                homeId: input.homeId || undefined,
                homeName: input.homeName || undefined,
                speciesName: input.speciesName || commonNameFromScientificName(input.scientificName),
                scientificName: input.scientificName || undefined,
                roomId: input.roomId || (input.roomKey && !input.roomKey.startsWith("rooms.") ? input.roomKey : undefined),
                roomKey: input.roomKey,
                positionInRoom: input.positionInRoom,
                notes: input.notes,
                updatedAt: new Date().toISOString()
              }
            : plant
        ),
        analyses: shouldUpdateUserSpeciesConfirmation
          ? (() => {
              const latestAnalysisId = current.analyses.find((analysis) => analysis.plantId === plantId)?.id;
              return current.analyses.map((analysis) =>
                analysis.id === latestAnalysisId
                  ? analysisWithUserSpeciesConfirmation(analysis, {
                      commonName: input.speciesName ?? existingPlant?.speciesName ?? null,
                      scientificName: input.scientificName ?? existingPlant?.scientificName ?? null
                    })
                  : analysis
              );
            })()
          : current.analyses
      }));
    },
    [repositories, state.plants]
  );

  const addPlantPhoto = useCallback(
    async (plantId: string, input: { url: string; storageId?: string; type: PhotoType; isCover?: boolean }) => {
      const photos = await addPlantPhotos(plantId, [input]);
      return photos[0];
    },
    [addPlantPhotos]
  );

  const setCoverPhoto = useCallback(
    async (plantId: string, photoId: string) => {
      await repositories?.photos.setCoverPhoto(plantId, photoId);
      setState((current) => ({
        ...current,
        photos: current.photos.map((photo) => (photo.plantId === plantId ? { ...photo, isCover: photo.id === photoId } : photo))
      }));
    },
    [repositories]
  );

  const updatePhotoType = useCallback(
    async (photoId: string, type: PhotoType) => {
      await repositories?.photos.updatePhotoType(photoId, type);
      setState((current) => ({ ...current, photos: current.photos.map((photo) => (photo.id === photoId ? { ...photo, type } : photo)) }));
    },
    [repositories]
  );

  const deletePlantPhoto = useCallback(
    async (plantId: string, photoId: string) => {
      if (!repositories) return "only-photo";

      const plantPhotos = getPlantPhotos(plantId);
      const result = await repositories.photos.deletePhoto(plantId, photoId, plantPhotos);
      if (result === "only-photo") {
        return result;
      }

      const deletedPhoto = plantPhotos.find((photo) => photo.id === photoId);
      const remaining = plantPhotos.filter((photo) => photo.id !== photoId);
      const promoted = deletedPhoto?.isCover ? remaining.find((photo) => photo.type === "overview") ?? remaining[0] : remaining.find((photo) => photo.isCover);

      setState((current) => ({
        ...current,
        photos: current.photos
          .filter((photo) => photo.id !== photoId)
          .map((photo) => (photo.plantId === plantId && promoted ? { ...photo, isCover: photo.id === promoted.id } : photo))
      }));

      return result;
    },
    [getPlantPhotos, repositories]
  );

  const addMilestone = useCallback(
    async (plantId: string, input: { type: PlantMilestone["type"]; eventDate: string; note?: string; photoId?: string }) => {
      if (!repositories) throw new Error("Plant collection is not ready.");
      const milestone = await repositories.milestones.addMilestone(plantId, input);
      let wateringCareEvent: PlantCareEvent | null = null;
      let manualWateringNextCheckAt: string | undefined;
      if (milestone.type === "watered" && milestone.eventDate) {
        const currentPlant = state.plants.find((plant) => plant.id === plantId);
        const currentRoom = currentPlant?.roomId ? state.rooms.find((room) => room.id === currentPlant.roomId) : undefined;
        const currentHome = currentPlant?.homeId ? state.homes.find((home) => home.id === currentPlant.homeId) : undefined;
        const weather = getCachedHomeWeatherContext(currentHome);
        const checkInDays = currentPlant ? nextSoilCheckAfterWatering({ plant: currentPlant, room: currentRoom, weather }) : 4;
        manualWateringNextCheckAt = toDateKey(addDays(new Date(`${milestone.eventDate}T12:00:00`), checkInDays));
        await repositories.plants.updateRecommendationState(plantId, {
          status: currentPlant?.status ?? "unknown",
          nextAction: null,
          nextCheckAt: manualWateringNextCheckAt,
          lastWateredAt: milestone.eventDate,
          careScheduleStatus: "active",
          notificationDueCycleKey: null
        });
        await repositories.careEvents.addCareEvent(plantId, { type: "watered", eventDate: milestone.eventDate, metadata: { source: "manual_history" } });
        wateringCareEvent = {
          id: `${plantId}-manual-watered-${Date.now()}`,
          plantId,
          type: "watered",
          createdAt: milestone.eventDate,
          metadata: { source: "manual_history" }
        };
      }
      const followUpReason = reasonForMilestone(milestone.type);
      if (followUpReason) {
        void scheduleFollowUp(plantId, followUpReason, { sourceMilestoneId: milestone.id, fromDate: milestone.eventDate ?? milestone.createdAt });
      }
      setState((current) => ({
        ...current,
        plants: current.plants.map((plant) =>
          plant.id === plantId && milestone.type === "watered" && milestone.eventDate
            ? {
                ...plant,
                lastWateredAt: milestone.eventDate,
                nextAction: null,
                nextCheckAt: manualWateringNextCheckAt ?? plant.nextCheckAt,
                careScheduleStatus: "active",
                notificationDueCycleKey: undefined
              }
            : plant
        ),
        milestones: [milestone, ...current.milestones],
        careEvents: wateringCareEvent ? [wateringCareEvent, ...current.careEvents] : current.careEvents
      }));
      return milestone;
    },
    [repositories, scheduleFollowUp, state.homes, state.plants, state.rooms]
  );

  const updateMilestone = useCallback(
    async (milestoneId: string, input: { type: PlantMilestone["type"]; eventDate?: string | null; note?: string; photoId?: string }) => {
      await repositories?.milestones.updateMilestone(milestoneId, input);
      const updatedAt = new Date().toISOString();
      const updatedFollowUpReason = reasonForMilestone(input.type);
      const existingMilestone = state.milestones.find((milestone) => milestone.id === milestoneId);
      if (updatedFollowUpReason && existingMilestone) {
        void scheduleFollowUp(existingMilestone.plantId, updatedFollowUpReason, { sourceMilestoneId: milestoneId, fromDate: input.eventDate ?? existingMilestone.eventDate ?? updatedAt });
      }
      setState((current) => ({
        ...current,
        milestones: current.milestones.map((milestone) =>
          milestone.id === milestoneId
            ? { ...milestone, type: input.type, eventDate: input.eventDate ?? null, updatedAt, note: input.note?.trim() || undefined, photoId: input.photoId }
            : milestone
        )
      }));
    },
    [repositories, scheduleFollowUp, state.milestones]
  );

  const deleteMilestone = useCallback(
    async (milestoneId: string) => {
      await repositories?.milestones.deleteMilestone(milestoneId);
      setState((current) => ({ ...current, milestones: current.milestones.filter((milestone) => milestone.id !== milestoneId || !milestone.isManual) }));
    },
    [repositories]
  );

  const waterPlant = useCallback(
    async (plantId: string) => {
      const currentPlant = state.plants.find((plant) => plant.id === plantId);
      const currentRoom = currentPlant?.roomId ? state.rooms.find((room) => room.id === currentPlant.roomId) : undefined;
      const currentHome = currentPlant?.homeId ? state.homes.find((home) => home.id === currentPlant.homeId) : undefined;
      const weather = getCachedHomeWeatherContext(currentHome);
      const checkInDays = currentPlant ? nextSoilCheckAfterWatering({ plant: currentPlant, room: currentRoom, weather }) : 4;
      const nextCheckAt = toDateKey(addDays(new Date(), checkInDays));
      if (!repositories || !currentPlant) throw new Error("Plant collection is not ready.");
      await repositories.plants.markWatered(plantId, nextCheckAt);
      await repositories.careEvents.addCareEvent(plantId, { type: "watered" });
      setState((current) => ({
        ...current,
        plants: current.plants.map((plant) =>
          plant.id === plantId
            ? {
                ...plant,
                nextAction: null,
                lastWateredAt: toDateKey(new Date()),
                nextCheckAt,
                careScheduleStatus: "active",
                notificationDueCycleKey: undefined
              }
            : plant
        ),
        careEvents: [{ id: `${plantId}-watered-${Date.now()}`, plantId, type: "watered", createdAt: toDateKey(new Date()) }, ...current.careEvents]
      }));
    },
    [repositories, state.plants, state.rooms, state.homes]
  );

  const completeSoilCheck = useCallback(
    async (plantId: string, result: SoilCheckResult, note?: string, actionSessionId?: string) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const actionKey = soilCheckActionKey({ plantId, result, actionSessionId });
      if (completedSoilCheckKeysRef.current.has(actionKey)) {
        console.info("care_action_idempotent_reuse", { plantId, action: "soil_checked", result, actionSessionId });
        const plant = state.plants.find((item) => item.id === plantId);
        return {
          reused: true,
          latestSoilResult: result,
          checkedAt: plant?.lastSoilCheckedAt ?? toDateKey(new Date()),
          nextCheckAt: plant?.nextCheckAt ?? null,
          taskState: {
            status: plant?.status ?? "healthy",
            nextAction: plant?.nextAction ?? null,
            careScheduleStatus: plant?.careScheduleStatus ?? "active"
          }
        };
      }

      const inFlight = soilCheckInFlightRef.current.get(actionKey);
      if (inFlight) {
        console.info("care_action_in_flight_reuse", { plantId, action: "soil_checked", result, actionSessionId });
        return inFlight;
      }

      const saveStartedAt = Date.now();
      const savePromise = (async () => {
      const currentPlant = state.plants.find((plant) => plant.id === plantId);
      if (!currentPlant) {
        throw new Error("Plant not found.");
      }

      const checkedAt = toDateKey(new Date());
      const plantMilestones = state.milestones.filter((milestone) => milestone.plantId === plantId);
      const plantHypothesisResolutions = state.hypothesisResolutions.filter((resolution) => resolution.plantId === plantId);
      const currentRoom = currentPlant.roomId ? state.rooms.find((room) => room.id === currentPlant.roomId) : undefined;
      const currentHome = currentPlant.homeId ? state.homes.find((home) => home.id === currentPlant.homeId) : undefined;
      const weather = getCachedHomeWeatherContext(currentHome);
      const resolution = calculateSoilCheckCareResolution(currentPlant, result, plantMilestones, plantHypothesisResolutions, {
        room: currentRoom,
        weather
      });
      const savedSoilResolution =
        result === "not_sure"
          ? null
          : await repositories.hypothesisResolutions.saveResolution(plantId, {
              hypothesis: "soil_condition",
              status: result === "slightly_damp" ? "ruled_out" : "confirmed",
              userResult: result,
              evidenceSource: "soil_check"
            });
      await repositories.plants.updateRecommendationState(plantId, {
        status: resolution.status,
        nextAction: resolution.nextAction,
        nextCheckAt: resolution.nextCheckAt,
        lastSoilCheckedAt: checkedAt,
        lastSoilResult: result,
        careScheduleStatus: resolution.careScheduleStatus,
        notificationDueCycleKey: null
      });
      await repositories.careEvents.addCareEvent(plantId, { type: "soil_checked", metadata: { result, followUp: resolution.replacementRecommendationId ?? "next_check_scheduled" } });
      console.info("care_schedule_recalculated", { result, profile: resolution.profile, nextCheckAt: resolution.nextCheckAt, checkInDays: resolution.checkInDays });
      const milestone = await repositories.milestones.addMilestone(plantId, {
        type: "soil_checked",
        eventDate: checkedAt,
        note
      });
      console.info("care_save_completed", {
        plantId,
        action: "soil_checked",
        result,
        actionSessionId,
        durationMs: Date.now() - saveStartedAt,
        reused: false
      });
      setState((current) => ({
        ...current,
        plants: current.plants.map((plant) =>
          plant.id === plantId
            ? {
                ...plant,
                status: resolution.status,
                nextAction: resolution.nextAction,
                nextCheckAt: resolution.nextCheckAt ?? undefined,
                lastSoilCheckedAt: checkedAt,
                lastSoilResult: result,
                careScheduleStatus: resolution.careScheduleStatus,
                notificationDueCycleKey: undefined
              }
            : plant
        ),
        careEvents: [
          { id: `${plantId}-soil-${Date.now()}`, plantId, type: "soil_checked", createdAt: checkedAt, metadata: { result } },
          ...current.careEvents
        ],
        milestones: [milestone, ...current.milestones],
        hypothesisResolutions: savedSoilResolution
          ? [
              savedSoilResolution,
              ...current.hypothesisResolutions.filter((item) => item.plantId !== plantId || item.hypothesis !== "soil_condition")
            ]
          : current.hypothesisResolutions
      }));
      completedSoilCheckKeysRef.current.add(actionKey);
      return {
        reused: false,
        milestone,
        latestSoilResult: result,
        checkedAt,
        nextCheckAt: resolution.nextCheckAt,
        taskState: {
          status: resolution.status,
          nextAction: resolution.nextAction,
          careScheduleStatus: resolution.careScheduleStatus
        }
      };
      })();

      soilCheckInFlightRef.current.set(actionKey, savePromise);
      try {
        return await savePromise;
      } catch (error) {
        console.warn("care_save_failed", {
          plantId,
          action: "soil_checked",
          result,
          actionSessionId,
          durationMs: Date.now() - saveStartedAt,
          message: error instanceof Error ? error.message : "Unknown error"
        });
        throw error;
      } finally {
        soilCheckInFlightRef.current.delete(actionKey);
      }
    },
    [repositories, state.hypothesisResolutions, state.milestones, state.plants, state.rooms, state.homes]
  );

  const recordSoilChecked = completeSoilCheck;

  const saveBaselineHistory = useCallback(
    async (plantId: string, input: { kind: "watering" | "repotting"; eventDate?: string; unknown?: boolean }) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const eventDate = input.unknown ? undefined : input.eventDate;
      if (!input.unknown && !eventDate) {
        throw new Error("baseline_event_date_required");
      }
      const existingBaseline = findExistingBaselineMilestone(state.milestones, plantId, input.kind);
      const requestedMilestoneType = baselineMilestoneType(input.kind, input.unknown);
      const requestedEventDate = eventDate ?? null;
      if (existingBaseline?.type === requestedMilestoneType && (existingBaseline.eventDate ?? null) === requestedEventDate) {
        return;
      }
      const upsertBaselineMilestone = async (type: PlantMilestone["type"], nextEventDate?: string) => {
        if (existingBaseline) {
          await repositories.milestones.updateMilestone(existingBaseline.id, { type, eventDate: nextEventDate ?? null });
          return {
            ...existingBaseline,
            type,
            eventDate: nextEventDate ?? null,
            updatedAt: new Date().toISOString(),
            note: undefined,
            photoId: undefined
          };
        }
        return repositories.milestones.addMilestone(plantId, { type, eventDate: nextEventDate ?? null });
      };

      if (input.kind === "watering" && !input.unknown) {
        const wateringEventDate = eventDate as string;
        const nextCheckAt = toDateKey(addDays(new Date(`${wateringEventDate}T12:00:00`), 4));
        const milestone = await upsertBaselineMilestone("watered", wateringEventDate);
        await repositories.careEvents.addCareEvent(plantId, { type: "watered", eventDate: wateringEventDate, metadata: { source: "baseline_history" } });
        await repositories.plants.updateRecommendationState(plantId, {
          status: state.plants.find((plant) => plant.id === plantId)?.status ?? "unknown",
          nextAction: state.plants.find((plant) => plant.id === plantId)?.nextAction ?? null,
          nextCheckAt,
          lastWateredAt: wateringEventDate,
          careScheduleStatus: "active",
          notificationDueCycleKey: null
        });
        setState((current) => ({
          ...current,
          plants: current.plants.map((plant) =>
            plant.id === plantId
              ? { ...plant, lastWateredAt: wateringEventDate, nextCheckAt, careScheduleStatus: "active", notificationDueCycleKey: undefined }
              : plant
          ),
          milestones: [milestone, ...current.milestones.filter((item) => item.id !== milestone.id)],
          careEvents: [{ id: `${plantId}-baseline-watered-${Date.now()}`, plantId, type: "watered", createdAt: wateringEventDate, metadata: { source: "baseline_history" } }, ...current.careEvents]
        }));
        return;
      }

      const milestoneType = baselineMilestoneType(input.kind, input.unknown);
      const milestone = await upsertBaselineMilestone(milestoneType, eventDate);
      const followUpReason = reasonForMilestone(milestone.type);
      if (followUpReason) {
        void scheduleFollowUp(plantId, followUpReason, { sourceMilestoneId: milestone.id, fromDate: milestone.eventDate ?? milestone.createdAt });
      }
      setState((current) => ({
        ...current,
        plants:
          input.kind === "watering" && input.unknown
            ? current.plants.map((plant) => (plant.id === plantId ? { ...plant, lastWateredAt: undefined } : plant))
            : current.plants,
        milestones: [milestone, ...current.milestones.filter((item) => item.id !== milestone.id)]
      }));
    },
    [repositories, scheduleFollowUp, state.milestones, state.plants]
  );

  const savePlantAnalysis = useCallback(
    async (
      plantId: string,
      input: {
        sourcePhotoIds: string[];
        detectedSpecies?: string | null;
        confidence?: number | null;
        condition?: Plant["status"];
        nextAction?: Plant["nextAction"];
        nextCheckInDays?: number | null;
        summary?: { en?: string | null; ru?: string | null };
        recommendations?: unknown;
        rawResult?: unknown;
        model?: string | null;
        analysisMode?: string | null;
      }
    ) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const analysisRecord = await repositories.analyses.addAnalysis({
        plantId,
        sourcePhotoIds: input.sourcePhotoIds,
        detectedSpecies: input.detectedSpecies,
        confidence: input.confidence,
        condition: input.condition,
        nextAction: input.nextAction,
        summaryEn: input.summary?.en,
        summaryRu: input.summary?.ru,
        recommendations: input.recommendations,
        rawResult: input.rawResult,
        model: input.model
      });

      const previousPlant = state.plants.find((plant) => plant.id === plantId);
      const previousAnalysis = state.analyses.find((analysis) => analysis.plantId === plantId);
      const plantFollowUps = state.followUps.filter((followUp) => followUp.plantId === plantId);
      const plantMilestones = state.milestones.filter((milestone) => milestone.plantId === plantId);
      const nextStatus =
        previousPlant && input.analysisMode === "plant_checkin"
          ? deriveRepeatedPhotoStatus({
              previousPlant,
              previousAnalysis,
              incomingCondition: input.condition,
              incomingRawResult: input.rawResult,
              followUps: plantFollowUps,
              milestones: plantMilestones
            })
          : input.condition;
      const nextCheckAt = input.nextCheckInDays != null ? toDateKey(addDays(new Date(), input.nextCheckInDays)) : undefined;
      if (input.condition || input.nextAction !== undefined || nextCheckAt) {
        await repositories.plants.updateRecommendationState(plantId, {
          status: nextStatus ?? previousPlant?.status ?? "unknown",
          nextAction: input.nextAction ?? null,
          nextCheckAt: nextCheckAt ?? previousPlant?.nextCheckAt ?? null,
          careScheduleStatus: nextCheckAt ? "active" : previousPlant?.careScheduleStatus,
          notificationDueCycleKey: null
        });
      }

      setState((current) => ({
        ...current,
        plants: current.plants.map((plant) =>
          plant.id === plantId
            ? {
                ...plant,
                status: nextStatus ?? plant.status,
                nextAction: input.nextAction ?? null,
                nextCheckAt: nextCheckAt ?? plant.nextCheckAt,
                careScheduleStatus: nextCheckAt ? "active" : plant.careScheduleStatus,
                notificationDueCycleKey: undefined
              }
            : plant
        ),
        analyses: [analysisRecord, ...current.analyses]
      }));

      const followUpReason = reasonForAnalysis(state.plants.find((plant) => plant.id === plantId) ?? ({ id: plantId, status: input.condition ?? "unknown" } as Plant), input.rawResult);
      if (followUpReason && !(input.analysisMode === "plant_checkin" && plantFollowUps.some((f) => f.taskType === "add_photo" && (f.status === "scheduled" || f.status === "due")))) {
        void scheduleFollowUp(plantId, followUpReason);
      }

      return analysisRecord;
    },
    [repositories, scheduleFollowUp, state.analyses, state.followUps, state.milestones, state.plants]
  );

  const completePhotoFollowUp = useCallback(
    async (plantId: string, followUpId: string, savedPhotos: PlantPhoto[], rawAnalysis: unknown) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const followUp = state.followUps.find((item) => item.id === followUpId);
      const result = classifyPlantCheckinResult(rawAnalysis);
      if (!followUp || followUp.plantId !== plantId) throw new Error("Follow-up not found.");
      const nextReason = nextReasonAfterPhotoCheck(followUp.reason, rawAnalysis, state.followUps.filter((f) => f.plantId === plantId && f.id !== followUpId), state.milestones.filter((m) => m.plantId === plantId));
      const nextFollowUpAt = nextFollowUpDate(nextReason, result);
      const raw = rawAnalysis && typeof rawAnalysis === "object" ? (rawAnalysis as PlantAnalysisRecord["rawResult"]) : undefined;
      const comparison = raw?.photoComparison;
      const summary = comparison?.message ?? {
        en:
          result === "improved"
            ? "The plant looks better in the new photos."
            : result === "worse"
              ? "The new photos show changes that need attention."
              : result === "unclear"
                ? "I reviewed the new photos, but the angle is too different for a confident comparison."
                : "There are no clear signs of change in the new photos.",
        ru:
          result === "improved"
            ? "На новых фото растению стало лучше."
            : result === "worse"
              ? "На новых фото есть изменения, которым нужно внимание."
              : result === "unclear"
                ? "Я изучила новые фото, но ракурс слишком отличается для уверенного сравнения."
                : "На новых фото нет заметных изменений."
      };

      const completed = await repositories.followUps.completeFollowUp(followUpId, {
        completedPhotoIds: savedPhotos.map((photo) => photo.id),
        result,
        summary,
        timelineEntry: {
          title: isRecoveryFollowUpReason(followUp.reason) ? { en: "Recovery check", ru: "Проверка восстановления" } : { en: "Photo check", ru: "Проверка по фото" },
          body: summary
        },
        comparison,
        nextFollowUpAt
      });

      const milestone = await repositories.milestones.addMilestone(plantId, {
        type: "follow_up_completed",
        eventDate: toDateKey(new Date()),
        note: localizedResultSummary(summary, "ru") ?? localizedResultSummary(summary, "en") ?? result,
        photoId: savedPhotos[0]?.id
      });

      let nextFollowUp: PlantFollowUp | null = null;
      if (nextReason) {
        nextFollowUp = await repositories.followUps.scheduleFollowUp(plantId, {
          reason: nextReason,
          taskType: "add_photo",
          dueAt: nextFollowUpAt
        });
      }

      setState((current) => ({
        ...current,
        followUps: [
          ...(nextFollowUp ? [nextFollowUp] : []),
          completed,
          ...current.followUps.filter((item) => item.id !== completed.id && item.id !== nextFollowUp?.id)
        ],
        milestones: [milestone, ...current.milestones]
      }));

      return completed;
    },
    [repositories, state.followUps, state.milestones]
  );

  const saveRecommendationRevision = useCallback(
    async (
      plantId: string,
      input: {
        analysisId: string;
        recommendations: PlantAnalysisRecord["recommendations"];
        structuredResult?: PlantAnalysisRecord["rawResult"];
        reasonType?: PlantRecommendationRevision["reasonType"];
        reasonText?: string;
        changedContext?: RecommendationChangedContext;
        contextSnapshot: RecommendationContextSnapshot;
        promptVersion?: string;
        recommendationVersion?: number;
        modelVersion?: string;
        impactLevel?: PlantRecommendationRevision["impactLevel"];
        changeSummary?: PlantRecommendationRevision["changeSummary"];
      }
    ) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const currentRevision =
        state.recommendationRevisions.find((revision) => revision.plantId === plantId && revision.isCurrent) ??
        state.recommendationRevisions.find((revision) => revision.plantId === plantId);
      if (
        currentRevision &&
        recommendationRevisionIsUnchanged({
          currentRevision,
          contextSnapshot: input.contextSnapshot,
          changedContext: input.changedContext ?? {
            home: { city: false, country: false, type: false, humidity: false, airConditioning: false, weather: false },
            room: { assignment: false, lightLevel: false, directSun: false, temperature: false, airConditioning: false },
            plant: { species: false, positionInRoom: false, lightCondition: false },
            care: { watering: false, repotting: false, soilCondition: false, history: false },
            system: { promptVersion: false, modelVersion: false }
          },
          recommendations: input.recommendations,
          structuredResult: input.structuredResult,
          promptVersion: input.promptVersion ?? RECOMMENDATION_PROMPT_VERSION,
          recommendationVersion: input.recommendationVersion ?? RECOMMENDATION_VERSION,
          modelVersion: input.modelVersion
        })
      ) {
        return { created: false, unchanged: true, revisionId: currentRevision.id };
      }

      const revisionResult = await repositories.recommendationRevisions.createRevision({
        plantId,
        analysisId: input.analysisId,
        recommendations: input.recommendations,
        structuredResult: input.structuredResult,
        reasonType: input.reasonType ?? "manual_refresh",
        reasonText: input.reasonText,
        changedContext: input.changedContext,
        contextSnapshot: input.contextSnapshot,
        promptVersion: input.promptVersion ?? RECOMMENDATION_PROMPT_VERSION,
        recommendationVersion: input.recommendationVersion ?? RECOMMENDATION_VERSION,
        modelVersion: input.modelVersion,
        impactLevel: input.impactLevel,
        changeSummary: input.changeSummary
      });
      const revisionId = revisionResult.revisionId;

      const raw = input.structuredResult ?? {};
      const nextAction = typeof raw.nextAction === "string" && raw.nextAction !== "none" ? (raw.nextAction as Plant["nextAction"]) : raw.nextAction === "none" ? null : undefined;
      const nextCheckInDays = typeof raw.nextCheckInDays === "number" ? raw.nextCheckInDays : undefined;
      const nextCheckAt = nextCheckInDays != null ? toDateKey(addDays(new Date(), nextCheckInDays)) : undefined;
      const latestPlant = latestStateRef.current.plants.find((plant) => plant.id === plantId);
      // A recommendation revision must not undo a recorded soil check or watering schedule.
      const preserveCareSchedule = Boolean(latestPlant && (latestPlant.lastSoilCheckedAt || latestPlant.lastWateredAt) &&
        (latestPlant.nextAction === "water" || latestPlant.nextAction === "check_soil" || latestPlant.careScheduleStatus === "active"));
      const updateSchedule = !preserveCareSchedule && (nextAction !== undefined || Boolean(nextCheckAt));
      if (updateSchedule && latestPlant) {
        await repositories.plants.updateRecommendationState(plantId, {
          nextAction: nextAction === undefined ? latestPlant.nextAction : nextAction,
          nextCheckAt: nextCheckAt ?? latestPlant.nextCheckAt ?? null,
          careScheduleStatus: nextCheckAt ? "active" : latestPlant.careScheduleStatus,
          notificationDueCycleKey: null
        });
      }

      const now = new Date().toISOString();
      const revision: PlantRecommendationRevision = {
        id: revisionId,
        plantId,
        analysisId: input.analysisId,
        recommendations: input.recommendations,
        structuredResult: input.structuredResult,
        reasonType: input.reasonType ?? "manual_refresh",
        reasonText: input.reasonText,
        changedContext: input.changedContext,
        contextSnapshot: input.contextSnapshot,
        promptVersion: input.promptVersion ?? RECOMMENDATION_PROMPT_VERSION,
        recommendationVersion: input.recommendationVersion ?? RECOMMENDATION_VERSION,
        modelVersion: input.modelVersion,
        impactLevel: input.impactLevel,
        changeSummary: input.changeSummary,
        isCurrent: true,
        createdAt: now,
        updatedAt: now
      };

      setState((current) => ({
        ...current,
        plants: current.plants.map((plant) =>
          plant.id === plantId && updateSchedule
            ? {
                ...plant,
                nextAction: nextAction === undefined ? plant.nextAction : nextAction,
                nextCheckAt: nextCheckAt ?? plant.nextCheckAt,
                careScheduleStatus: nextCheckAt ? "active" : plant.careScheduleStatus,
                notificationDueCycleKey: undefined,
                updatedAt: now
              }
            : plant
        ),
        recommendationRevisions: [
          revision,
          ...current.recommendationRevisions.map((item) => (item.plantId === plantId ? { ...item, isCurrent: false } : item))
        ]
      }));
      return revisionResult;
    },
    [repositories, state.plants, state.recommendationRevisions]
  );

  const resolvePlantHypothesis = useCallback(
    async (plantId: string, hypothesis: PlantHypothesis, status: PlantHypothesisStatus, userResult: string) => {
      if (!repositories) {
        throw new Error("Plant collection is not ready.");
      }

      const resolution = await repositories.hypothesisResolutions.saveResolution(plantId, {
        hypothesis,
        status,
        userResult,
        evidenceSource: "user_confirmation"
      });

      setState((current) => ({
        ...current,
        hypothesisResolutions: [
          resolution,
          ...current.hypothesisResolutions.filter((item) => item.plantId !== plantId || item.hypothesis !== hypothesis)
        ]
      }));
    },
    [repositories]
  );

  const updatePlantNotification = useCallback(
    async (plantId: string, enabled: boolean) => {
      await repositories?.plants.updateRecommendationState(plantId, {
        status: state.plants.find((plant) => plant.id === plantId)?.status ?? "unknown",
        nextAction: state.plants.find((plant) => plant.id === plantId)?.nextAction ?? null,
        nextCheckAt: state.plants.find((plant) => plant.id === plantId)?.nextCheckAt ?? null,
        notificationEnabled: enabled
      });
      setState((current) => ({
        ...current,
        plants: current.plants.map((plant) => (plant.id === plantId ? { ...plant, notificationEnabled: enabled } : plant))
      }));
    },
    [repositories, state.plants]
  );

  const updatePlantNextCheck = useCallback(
    async (plantId: string, nextCheckAt?: string) => {
      const plant = state.plants.find((item) => item.id === plantId);
      await repositories?.plants.updateRecommendationState(plantId, {
        status: plant?.status ?? "unknown",
        nextAction: plant?.nextAction ?? null,
        nextCheckAt: nextCheckAt ?? null,
        careScheduleStatus: nextCheckAt ? "active" : "needs_first_check",
        notificationDueCycleKey: null
      });
      setState((current) => ({
        ...current,
        plants: current.plants.map((item) =>
          item.id === plantId
            ? {
                ...item,
                nextCheckAt,
                careScheduleStatus: nextCheckAt ? "active" : "needs_first_check",
                notificationDueCycleKey: undefined
              }
            : item
        )
      }));
      console.info("care_schedule_recalculated", { plantId, nextCheckAt });
    },
    [repositories, state.plants]
  );

  const deletePlant = useCallback(
    async (plantId: string) => {
      if (!repositories) return;
      const storagePaths = state.photos.filter((photo) => photo.plantId === plantId).map((photo) => photo.storagePath).filter(Boolean) as string[];
      await repositories.plants.deletePlant(plantId, storagePaths);
      setState((current) => ({
        plants: current.plants.filter((plant) => plant.id !== plantId),
        photos: current.photos.filter((photo) => photo.plantId !== plantId),
        careEvents: current.careEvents.filter((event) => event.plantId !== plantId),
        milestones: current.milestones.filter((milestone) => milestone.plantId !== plantId),
        followUps: current.followUps.filter((followUp) => followUp.plantId !== plantId),
        analyses: current.analyses.filter((analysis) => analysis.plantId !== plantId),
        recommendationRevisions: current.recommendationRevisions.filter((revision) => revision.plantId !== plantId),
        hypothesisResolutions: current.hypothesisResolutions.filter((resolution) => resolution.plantId !== plantId),
        homes: current.homes,
        rooms: current.rooms,
        secondaryDataReady: current.secondaryDataReady,
        secondaryDataStatus: current.secondaryDataStatus,
        secondaryLoadState: current.secondaryLoadState
      }));
    },
    [repositories, state.photos]
  );

  const value = useMemo(
    () => ({
      ...state,
      status,
      error,
      userId: user?.id ?? null,
      userEmail: user?.email ?? null,
      retry: bootstrap,
      signOut,
      getPlant,
      getPlantPhotos,
      getCoverPhoto,
      getPlantCareEvents,
      getPlantMilestones,
      getPlantFollowUps,
      getAllPlantFollowUps,
      getLatestCompletedFollowUp,
      getPlantAnalysis,
      getPlantAnalyses,
      getCurrentRecommendationRevision,
      getPlantHypothesisResolutions,
      ensureFullPhotoUrl,
      addPlant,
      updatePlant,
      addHome,
      createFirstHomeWithLegacyImport,
      importLegacyPlantsToHome,
      updateHome,
      deleteHome,
      addRoom,
      updateRoom,
      deleteRoom,
      roomExists,
      addPlantPhoto,
      addPlantPhotos,
      setCoverPhoto,
      updatePhotoType,
      deletePlantPhoto,
      addMilestone,
      updateMilestone,
      deleteMilestone,
      waterPlant,
      completeSoilCheck,
      recordSoilChecked,
      saveBaselineHistory,
      savePlantAnalysis,
      completePhotoFollowUp,
      saveRecommendationRevision,
      resolvePlantHypothesis,
      updatePlantNotification,
      updatePlantNextCheck,
      deletePlant
    }),
    [
      addMilestone,
      addPlant,
      addPlantPhoto,
      addPlantPhotos,
      addHome,
      addRoom,
      bootstrap,
      createFirstHomeWithLegacyImport,
      deleteHome,
      deleteMilestone,
      deleteRoom,
      deletePlant,
      deletePlantPhoto,
      error,
      ensureFullPhotoUrl,
      getCoverPhoto,
      getCurrentRecommendationRevision,
      getPlant,
      getPlantAnalysis,
      getPlantAnalyses,
      getPlantHypothesisResolutions,
      getPlantCareEvents,
      getPlantFollowUps,
      getAllPlantFollowUps,
      getPlantMilestones,
      getLatestCompletedFollowUp,
      getPlantPhotos,
      completeSoilCheck,
      completePhotoFollowUp,
      recordSoilChecked,
      importLegacyPlantsToHome,
      saveBaselineHistory,
      savePlantAnalysis,
      saveRecommendationRevision,
      resolvePlantHypothesis,
      roomExists,
      setCoverPhoto,
      signOut,
      state,
      status,
      updateMilestone,
      updateHome,
      updatePhotoType,
      updatePlant,
      updatePlantNextCheck,
      updatePlantNotification,
      updateRoom,
      user?.email,
      user?.id,
      waterPlant
    ]
  );

  return <PlantStoreContext.Provider value={value}>{children}</PlantStoreContext.Provider>;
}

export function usePlantStore() {
  const context = useContext(PlantStoreContext);

  if (!context) {
    throw new Error("usePlantStore must be used inside PlantStoreProvider");
  }

  return context;
}

