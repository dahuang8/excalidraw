import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { loadFromBlob } from "@excalidraw/excalidraw/data/blob";
import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { FilledButton } from "@excalidraw/excalidraw/components/FilledButton";
import { TextField } from "@excalidraw/excalidraw/components/TextField";
import {
  LoadIcon,
  RetryIcon,
  TrashIcon,
  downloadIcon,
  save,
} from "@excalidraw/excalidraw/components/icons";
import React, { useCallback, useEffect, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import {
  deleteDrawing,
  getDrawingDownloadUrl,
  listDrawings,
  loadDrawingBlob,
  login,
  logout,
  saveDrawing,
  signup,
  updateDrawing,
} from "../data/userServer";

import "./UserDrawingsDialog.scss";

import type { ServerDrawing, ServerUser } from "../data/userServer";

type UserDrawingsDialogProps = {
  activeDrawing: ServerDrawing | null;
  excalidrawAPI: ExcalidrawImperativeAPI;
  onCloseRequest: () => void;
  onActiveDrawingChange: (drawing: ServerDrawing | null) => void;
  onUserChange: (user: ServerUser | null) => void;
  user: ServerUser | null;
};

const formatDate = (date: string) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(date));

const formatBytes = (bytes: number) => {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

export const UserDrawingsDialog = ({
  activeDrawing,
  excalidrawAPI,
  onCloseRequest,
  onActiveDrawingChange,
  onUserChange,
  user,
}: UserDrawingsDialogProps) => {
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [drawings, setDrawings] = useState<ServerDrawing[]>([]);
  const [drawingName, setDrawingName] = useState(
    excalidrawAPI.getName() || "Untitled",
  );
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  const refreshDrawings = useCallback(async () => {
    if (!user) {
      setDrawings([]);
      return;
    }

    setIsBusy(true);
    try {
      setDrawings(await listDrawings());
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setIsBusy(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      refreshDrawings();
    }
  }, [refreshDrawings, user]);

  const handleAuth = async () => {
    setIsBusy(true);
    setMessage(null);

    try {
      const nextUser =
        authMode === "login"
          ? await login(username, password)
          : await signup(username, password);
      onUserChange(nextUser);
      setPassword("");
      setMessage({
        type: "success",
        text: authMode === "login" ? "Logged in." : "Account created.",
      });
      setDrawings(await listDrawings());
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setIsBusy(false);
    }
  };

  const handleLogout = async () => {
    setIsBusy(true);
    setMessage(null);

    try {
      await logout();
      onActiveDrawingChange(null);
      onUserChange(null);
      setDrawings([]);
      setPassword("");
      setMessage({ type: "success", text: "Logged out." });
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSave = async () => {
    setIsBusy(true);
    setMessage(null);

    try {
      const name = drawingName.trim() || "Untitled";
      const serialized = serializeAsJSON(
        excalidrawAPI.getSceneElements(),
        excalidrawAPI.getAppState(),
        excalidrawAPI.getFiles(),
        "local",
      );
      const drawing = activeDrawing
        ? await updateDrawing(activeDrawing.id, name, serialized)
        : await saveDrawing(name, serialized);
      setDrawings((currentDrawings) => [
        drawing,
        ...currentDrawings.filter((item) => item.id !== drawing.id),
      ]);
      onActiveDrawingChange(drawing);
      excalidrawAPI.updateScene({
        appState: { name },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      excalidrawAPI.setToast({ message: "Saved to server." });
      setMessage({ type: "success", text: "Saved to server." });
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setIsBusy(false);
    }
  };

  const handleLoad = async (drawing: ServerDrawing) => {
    if (
      excalidrawAPI.getSceneElements().length > 0 &&
      !window.confirm(`Load "${drawing.name}" and replace the current canvas?`)
    ) {
      return;
    }

    setIsBusy(true);
    setMessage(null);

    try {
      const blob = await loadDrawingBlob(drawing.id);
      const data = await loadFromBlob(
        blob,
        excalidrawAPI.getAppState(),
        excalidrawAPI.getSceneElementsIncludingDeleted(),
      );

      if (data.files) {
        excalidrawAPI.addFiles(Object.values(data.files));
      }
      excalidrawAPI.updateScene({
        elements: data.elements || [],
        appState: {
          ...data.appState,
          name: drawing.name,
        },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      onActiveDrawingChange(drawing);
      setDrawingName(drawing.name);
      excalidrawAPI.setToast({ message: "Loaded from server." });
      onCloseRequest();
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownload = (drawing: ServerDrawing) => {
    const anchor = document.createElement("a");
    anchor.href = getDrawingDownloadUrl(drawing.id);
    anchor.download = `${drawing.name}.excalidraw`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const handleDelete = async (drawing: ServerDrawing) => {
    if (!window.confirm(`Delete "${drawing.name}" from the server?`)) {
      return;
    }

    setIsBusy(true);
    setMessage(null);

    try {
      await deleteDrawing(drawing.id);
      setDrawings((currentDrawings) =>
        currentDrawings.filter((item) => item.id !== drawing.id),
      );
      if (activeDrawing?.id === drawing.id) {
        onActiveDrawingChange(null);
      }
      setMessage({ type: "success", text: "Deleted from server." });
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Dialog
      title="Server drawings"
      onCloseRequest={onCloseRequest}
      size="regular"
    >
      <div className="UserDrawingsDialog">
        {!user ? (
          <div className="UserDrawingsDialog__auth">
            <div className="UserDrawingsDialog__tabs" role="tablist">
              <button
                type="button"
                className={authMode === "login" ? "is-active" : undefined}
                onClick={() => setAuthMode("login")}
              >
                Log in
              </button>
              <button
                type="button"
                className={authMode === "signup" ? "is-active" : undefined}
                onClick={() => setAuthMode("signup")}
              >
                Sign up
              </button>
            </div>
            <TextField
              label="Username"
              value={username}
              onChange={setUsername}
              fullWidth
            />
            <TextField
              label="Password"
              value={password}
              onChange={setPassword}
              isRedacted
              fullWidth
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  handleAuth();
                }
              }}
            />
            <FilledButton
              fullWidth
              onClick={handleAuth}
              disabled={isBusy}
              label={authMode === "login" ? "Log in" : "Sign up"}
            />
          </div>
        ) : (
          <>
            <div className="UserDrawingsDialog__account">
              <div>
                <div className="UserDrawingsDialog__accountLabel">
                  Signed in
                </div>
                <div className="UserDrawingsDialog__username">
                  {user.username}
                </div>
              </div>
              <FilledButton
                variant="outlined"
                color="muted"
                onClick={handleLogout}
                disabled={isBusy}
                label="Log out"
              />
            </div>

            <div className="UserDrawingsDialog__save">
              <TextField
                label="Drawing name"
                value={drawingName}
                onChange={setDrawingName}
                fullWidth
              />
              <FilledButton
                icon={save}
                onClick={handleSave}
                disabled={isBusy}
                label={activeDrawing ? "Save now" : "Save"}
              />
            </div>
            {activeDrawing && (
              <div className="UserDrawingsDialog__active">
                Autosaving to {activeDrawing.name}
              </div>
            )}

            <div className="UserDrawingsDialog__listHeader">
              <span>Saved drawings</span>
              <FilledButton
                variant="icon"
                color="muted"
                icon={RetryIcon}
                onClick={refreshDrawings}
                disabled={isBusy}
                label="Refresh"
              />
            </div>

            {drawings.length > 0 ? (
              <div className="UserDrawingsDialog__list">
                {drawings.map((drawing) => (
                  <div className="UserDrawingsDialog__drawing" key={drawing.id}>
                    <div className="UserDrawingsDialog__drawingMeta">
                      <div
                        className="UserDrawingsDialog__drawingName"
                        title={
                          activeDrawing?.id === drawing.id
                            ? "Active autosave drawing"
                            : undefined
                        }
                      >
                        {drawing.name}
                        {activeDrawing?.id === drawing.id ? " (active)" : ""}
                      </div>
                      <div className="UserDrawingsDialog__drawingDetails">
                        {formatDate(drawing.updatedAt)} -{" "}
                        {formatBytes(drawing.sizeBytes)}
                      </div>
                    </div>
                    <div className="UserDrawingsDialog__drawingActions">
                      <FilledButton
                        variant="icon"
                        color="primary"
                        icon={LoadIcon}
                        onClick={() => handleLoad(drawing)}
                        disabled={isBusy}
                        label={`Load ${drawing.name}`}
                      />
                      <FilledButton
                        variant="icon"
                        color="muted"
                        icon={downloadIcon}
                        onClick={() => handleDownload(drawing)}
                        disabled={isBusy}
                        label={`Download ${drawing.name}`}
                      />
                      <FilledButton
                        variant="icon"
                        color="danger"
                        icon={TrashIcon}
                        onClick={() => handleDelete(drawing)}
                        disabled={isBusy}
                        label={`Delete ${drawing.name}`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="UserDrawingsDialog__empty">
                No server drawings yet.
              </div>
            )}
          </>
        )}

        {message && (
          <div
            className={`UserDrawingsDialog__message UserDrawingsDialog__message--${message.type}`}
          >
            {message.text}
          </div>
        )}
      </div>
    </Dialog>
  );
};
