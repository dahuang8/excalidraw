export type ServerUser = {
  username: string;
  createdAt: string;
  lastActiveDrawingId: string | null;
};

export type ServerDrawing = {
  id: string;
  username: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  sizeBytes: number;
};

export class UserServerError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const requestJson = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body instanceof Blob
        ? {}
        : { "content-type": "application/json" }),
      ...init?.headers,
    },
  });

  let payload: any = null;
  try {
    payload = await response.json();
  } catch (error) {
    // ignore non-JSON responses
  }

  if (!response.ok) {
    throw new UserServerError(
      payload?.error || "Server request failed.",
      response.status,
    );
  }

  return payload as T;
};

export const getCurrentUser = async () => {
  const { user } = await requestJson<{ user: ServerUser | null }>("/api/me");
  return user;
};

export const signup = async (username: string, password: string) => {
  const { user } = await requestJson<{ user: ServerUser }>("/api/signup", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  return user;
};

export const login = async (username: string, password: string) => {
  const { user } = await requestJson<{ user: ServerUser }>("/api/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  return user;
};

export const logout = async () => {
  await requestJson<{ ok: true }>("/api/logout", {
    method: "POST",
  });
};

export const listDrawings = async () => {
  const { drawings } = await requestJson<{ drawings: ServerDrawing[] }>(
    "/api/drawings",
  );
  return drawings;
};

export const saveDrawing = async (name: string, serializedScene: string) => {
  const response = await fetch(
    `/api/drawings?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/vnd.excalidraw+json",
      },
      body: serializedScene,
    },
  );

  let payload: any = null;
  try {
    payload = await response.json();
  } catch (error) {
    // ignore non-JSON responses
  }

  if (!response.ok) {
    throw new UserServerError(
      payload?.error || "Could not save drawing.",
      response.status,
    );
  }

  return payload.drawing as ServerDrawing;
};

export const updateDrawing = async (
  drawingId: string,
  name: string,
  serializedScene: string,
) => {
  const response = await fetch(
    `/api/drawings/${drawingId}?name=${encodeURIComponent(name)}`,
    {
      method: "PUT",
      credentials: "same-origin",
      headers: {
        "content-type": "application/vnd.excalidraw+json",
      },
      body: serializedScene,
    },
  );

  let payload: any = null;
  try {
    payload = await response.json();
  } catch (error) {
    // ignore non-JSON responses
  }

  if (!response.ok) {
    throw new UserServerError(
      payload?.error || "Could not update drawing.",
      response.status,
    );
  }

  return payload.drawing as ServerDrawing;
};

export const loadDrawingBlob = async (drawingId: string) => {
  const response = await fetch(`/api/drawings/${drawingId}`, {
    credentials: "same-origin",
  });

  if (!response.ok) {
    let payload: any = null;
    try {
      payload = await response.json();
    } catch (error) {
      // ignore non-JSON responses
    }
    throw new UserServerError(
      payload?.error || "Could not load drawing.",
      response.status,
    );
  }

  return response.blob();
};

export const deleteDrawing = async (drawingId: string) => {
  await requestJson<{ ok: true }>(`/api/drawings/${drawingId}`, {
    method: "DELETE",
  });
};

export const getDrawingDownloadUrl = (drawingId: string) =>
  `/api/drawings/${drawingId}/download`;
