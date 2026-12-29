/**
 * @module store/slices/modalSlice
 *
 * Manages visibility and target state for global modals, DDL creation dialogs,
 * and connection error popups.
 */
import type { AppSliceCreator, ModalSlice } from "../types";

export const createModalSlice: AppSliceCreator<ModalSlice> = (set) => ({
  newConnectionDefaultFolder: "",
  editingConnection: null,
  installExtensionsConnectionId: null,
  createRoleConnectionId: null,
  createTablespaceConnectionId: null,
  createEventTriggerConnectionId: null,
  createFunctionTarget: null,
  createTriggerTarget: null,
  createViewTarget: null,
  createPublicationConnectionId: null,
  createSubscriptionTarget: null,
  connectionErrorPopup: null,
  modals: {
    newConnection: false,
    driverManager: false,
    transactionLog: false,
    globalSearch: false,
    themePicker: false,
    featureFlags: false,
    about: false,
  },

  /** Opens the new connection wizard, optionally pre-selecting a default folder. */
  openNewConnectionModal: (defaultFolder = "") => {
    set((s) => ({
      newConnectionDefaultFolder: defaultFolder,
      editingConnection: null,
      modals: { ...s.modals, newConnection: true },
    }));
  },

  /** Opens the connection wizard in edit mode for an existing connection. */
  openEditConnectionModal: (conn) => {
    set((s) => ({
      editingConnection: conn,
      newConnectionDefaultFolder: conn.folder || "",
      modals: { ...s.modals, newConnection: true },
    }));
  },

  /** Opens the install extensions modal for the given connection. */
  openInstallExtensionsModal: (connectionId) => {
    set({ installExtensionsConnectionId: connectionId });
  },

  /** Closes the install extensions modal. */
  closeInstallExtensionsModal: () => {
    set({ installExtensionsConnectionId: null });
  },

  /** Opens the create role modal for the given connection. */
  openCreateRoleModal: (connectionId) => {
    set({ createRoleConnectionId: connectionId });
  },

  /** Closes the create role modal. */
  closeCreateRoleModal: () => {
    set({ createRoleConnectionId: null });
  },

  /** Opens the create tablespace modal for the given connection. */
  openCreateTablespaceModal: (connectionId) => {
    set({ createTablespaceConnectionId: connectionId });
  },

  /** Closes the create tablespace modal. */
  closeCreateTablespaceModal: () => {
    set({ createTablespaceConnectionId: null });
  },

  /** Opens the create event trigger modal for the given connection. */
  openCreateEventTriggerModal: (connectionId) => {
    set({ createEventTriggerConnectionId: connectionId });
  },

  /** Closes the create event trigger modal. */
  closeCreateEventTriggerModal: () => {
    set({ createEventTriggerConnectionId: null });
  },

  /** Opens the create function modal for the given connection and optional schema. */
  openCreateFunctionModal: (connectionId, schema) => {
    set({ createFunctionTarget: { connectionId, schema: schema ?? null } });
  },

  /** Closes the create function modal. */
  closeCreateFunctionModal: () => {
    set({ createFunctionTarget: null });
  },

  /** Opens the create trigger modal for the given connection, table, and optional schema. */
  openCreateTriggerModal: (connectionId, tableName, schema) => {
    set({
      createTriggerTarget: {
        connectionId,
        tableName: tableName ?? null,
        schema: schema ?? null,
      },
    });
  },

  /** Closes the create trigger modal. */
  closeCreateTriggerModal: () => {
    set({ createTriggerTarget: null });
  },

  /** Opens the create/edit view modal for the given connection, schema, and optional view name. */
  openCreateViewModal: (connectionId, schema, editingViewName) => {
    set({
      createViewTarget: {
        connectionId,
        schema: schema ?? null,
        editingViewName: editingViewName ?? null,
      },
    });
  },

  /** Closes the create/edit view modal. */
  closeCreateViewModal: () => {
    set({ createViewTarget: null });
  },

  /** Opens the create publication modal for the given connection. */
  openCreatePublicationModal: (connectionId) => {
    set({ createPublicationConnectionId: connectionId });
  },

  /** Closes the create publication modal. */
  closeCreatePublicationModal: () => {
    set({ createPublicationConnectionId: null });
  },

  /** Opens the create/edit subscription modal for the given connection. */
  openCreateSubscriptionModal: (connectionId, editingSubscription) => {
    set({
      createSubscriptionTarget: {
        connectionId,
        editingSubscription: editingSubscription ?? null,
      },
    });
  },

  /** Closes the create/edit subscription modal. */
  closeCreateSubscriptionModal: () => {
    set({ createSubscriptionTarget: null });
  },

  /** Displays the connection error popup dialog for a failed connection attempt. */
  showConnectionErrorPopup: (connectionId, connectionName, error) => {
    set({ connectionErrorPopup: { connectionId, connectionName, error } });
  },

  /** Dismisses the currently visible connection error popup. */
  dismissConnectionErrorPopup: () => {
    set({ connectionErrorPopup: null });
  },

  /** Opens or closes a global modal dialog by key. */
  setModal: (modal, open) => {
    set((s) => ({
      modals: { ...s.modals, [modal]: open },
      ...(modal === "newConnection" && !open ? { editingConnection: null } : {}),
    }));
  },
});
