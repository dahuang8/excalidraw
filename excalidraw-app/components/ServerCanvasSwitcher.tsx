import Spinner from "@excalidraw/excalidraw/components/Spinner";
import {
  PlusIcon,
  checkIcon,
  save,
  warning,
} from "@excalidraw/excalidraw/components/icons";
import React, { useEffect, useRef, useState } from "react";

import { listDrawings } from "../data/userServer";

import "./ServerCanvasSwitcher.scss";

import type { ServerDrawing, ServerUser } from "../data/userServer";

export type ServerSaveStatus =
  | "idle"
  | "pending"
  | "saving"
  | "saved"
  | "error";

type ServerCanvasSwitcherProps = {
  activeDrawingId: string | null;
  canvasName: string;
  defaultCanvasName: string;
  saveStatus: ServerSaveStatus;
  user: ServerUser | null;
  onLoginRequest: () => void;
  onNewCanvas: () => Promise<void> | void;
  onRename: (name: string) => void;
  onSwitchCanvas: (drawing: ServerDrawing) => Promise<void> | void;
};

const getStatusTitle = (status: ServerSaveStatus, user: ServerUser | null) => {
  if (!user) {
    return "Server autosave is off";
  }

  switch (status) {
    case "pending":
      return "Changes pending";
    case "saving":
      return "Saving";
    case "saved":
      return "Saved";
    case "error":
      return "Autosave failed";
    case "idle":
    default:
      return "Ready to autosave";
  }
};

const StatusIcon = ({
  status,
  user,
}: {
  status: ServerSaveStatus;
  user: ServerUser | null;
}) => {
  if (!user) {
    return <span className="ServerCanvasSwitcher__statusDot" />;
  }

  if (status === "saving") {
    return <Spinner size="1rem" />;
  }

  if (status === "error") {
    return <>{warning}</>;
  }

  if (status === "saved") {
    return <>{checkIcon}</>;
  }

  return <>{save}</>;
};

export const ServerCanvasSwitcher = ({
  activeDrawingId,
  canvasName,
  defaultCanvasName,
  saveStatus,
  user,
  onLoginRequest,
  onNewCanvas,
  onRename,
  onSwitchCanvas,
}: ServerCanvasSwitcherProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [drawings, setDrawings] = useState<ServerDrawing[]>([]);
  const [isLoadingDrawings, setIsLoadingDrawings] = useState(false);
  const [localName, setLocalName] = useState(canvasName || defaultCanvasName);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLocalName(canvasName || defaultCanvasName);
  }, [canvasName, defaultCanvasName]);

  useEffect(() => {
    if (!isOpen || !user) {
      return;
    }

    let isMounted = true;
    setIsLoadingDrawings(true);
    listDrawings()
      .then((nextDrawings) => {
        if (isMounted) {
          setDrawings(nextDrawings);
        }
      })
      .catch((error) => {
        console.warn("Failed to list server drawings", error);
      })
      .finally(() => {
        if (isMounted) {
          setIsLoadingDrawings(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen, user]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isOpen]);

  const commitName = () => {
    const nextName = localName.trim() || defaultCanvasName;
    setLocalName(nextName);
    onRename(nextName);
  };

  const handleNewCanvas = async () => {
    if (!user) {
      onLoginRequest();
      return;
    }

    setIsOpen(false);
    await onNewCanvas();
  };

  return (
    <div className="ServerCanvasSwitcher" ref={rootRef}>
      <div className="ServerCanvasSwitcher__control">
        <span
          className={`ServerCanvasSwitcher__status ServerCanvasSwitcher__status--${
            user ? saveStatus : "offline"
          }`}
          title={getStatusTitle(saveStatus, user)}
          aria-label={getStatusTitle(saveStatus, user)}
        >
          <StatusIcon status={saveStatus} user={user} />
        </span>
        <input
          className="ServerCanvasSwitcher__name"
          value={localName}
          onChange={(event) => setLocalName(event.target.value)}
          onBlur={commitName}
          onFocus={(event) => event.target.select()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
            if (event.key === "Escape") {
              setLocalName(canvasName || defaultCanvasName);
              event.currentTarget.blur();
            }
          }}
          aria-label="Canvas name"
        />
        <button
          className="ServerCanvasSwitcher__toggle"
          type="button"
          onClick={() => {
            if (!user) {
              onLoginRequest();
              return;
            }
            setIsOpen((value) => !value);
          }}
          aria-label="Switch canvas"
          title="Switch canvas"
        >
          <span aria-hidden />
        </button>
      </div>
      <button
        className="ServerCanvasSwitcher__new"
        type="button"
        onClick={handleNewCanvas}
        title="New Canvas"
      >
        <span aria-hidden>{PlusIcon}</span>
        New Canvas
      </button>
      {isOpen && user && (
        <div className="ServerCanvasSwitcher__menu">
          <div className="ServerCanvasSwitcher__menuHeader">Saved canvases</div>
          {isLoadingDrawings ? (
            <div className="ServerCanvasSwitcher__loading">
              <Spinner size="1.125rem" />
            </div>
          ) : drawings.length > 0 ? (
            drawings.map((drawing) => (
              <button
                className="ServerCanvasSwitcher__menuItem"
                type="button"
                key={drawing.id}
                onClick={async () => {
                  setIsOpen(false);
                  await onSwitchCanvas(drawing);
                }}
              >
                <span>{drawing.name}</span>
                {activeDrawingId === drawing.id && (
                  <span className="ServerCanvasSwitcher__activeLabel">
                    Active
                  </span>
                )}
              </button>
            ))
          ) : (
            <div className="ServerCanvasSwitcher__empty">No saved canvases</div>
          )}
        </div>
      )}
    </div>
  );
};
