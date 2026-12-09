
/**
 * Walter & Co AI Workspace frontend.
 *
 * AI Chat remains connected to /api/chat.
 * Website Editor creates an isolated GitHub branch
 * and applies AI-generated changes to that branch only.
 */

const chatMessages = document.getElementById("chat-messages");
const userInput = document.getElementById("user-input");
const sendButton = document.getElementById("send-button");
const typingIndicator = document.getElementById("typing-indicator");

const chatTab = document.getElementById("chat-tab");
const editorTab = document.getElementById("editor-tab");
const chatView = document.getElementById("chat-view");
const editorView = document.getElementById("editor-view");

const editorPrompt = document.getElementById("editor-prompt");
const editorSubmit = document.getElementById("editor-submit");

let chatHistory = [
  {
    role: "assistant",
    content: "Hello! I'm your AI assistant. How can I help you today?",
  },
];

let isProcessing = false;
let isEditing = false;
let editorSession = null;

// Create a status area for editor feedback.
let editorStatus = null;
let editorPreview = null;

if (editorPrompt && editorSubmit) {
  editorStatus = document.createElement("div");
  editorStatus.id = "editor-status";
  editorStatus.setAttribute("role", "status");
  editorStatus.setAttribute("aria-live", "polite");
  editorStatus.style.marginTop = "12px";
  editorStatus.style.whiteSpace = "pre-wrap";

  editorSubmit.insertAdjacentElement("afterend", editorStatus);

  // Preview panel is created here so the existing HTML does not need changing.
  editorPreview = document.createElement("div");
  editorPreview.id = "editor-preview";
  editorPreview.style.marginTop = "16px";
  editorPreview.style.padding = "14px";
  editorPreview.style.border = "1px solid #d1d5db";
  editorPreview.style.borderRadius = "8px";
  editorPreview.style.display = "none";
  editorStatus.insertAdjacentElement("afterend", editorPreview);

  editorSubmit.disabled = true;
  editorSubmit.textContent = "Apply AI changes";

  editorPrompt.addEventListener("input", () => {
    editorSubmit.disabled =
      !editorPrompt.value.trim() || isEditing;
  });

  editorSubmit.addEventListener("click", applyEditorChanges);
}

// Switch between chat and editor.
function showView(view) {
  const showChat = view === "chat";

  chatView.classList.toggle("hidden", !showChat);
  editorView.classList.toggle("hidden", showChat);

  chatTab.setAttribute("aria-selected", String(showChat));
  editorTab.setAttribute("aria-selected", String(!showChat));

  if (showChat) {
    userInput.focus();
  } else if (editorPrompt) {
    editorPrompt.focus();
  }
}

chatTab.addEventListener("click", () => showView("chat"));
editorTab.addEventListener("click", () => showView("editor"));

// Create a new isolated website editing session.
async function createEditorSession(prompt) {
  const response = await fetch("/api/editor/session", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ prompt }),
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(
      result.error || `Session creation failed (${response.status}).`
    );
  }

  if (result.status !== "SESSION_CREATED" || !result.branch) {
    throw new Error("GitHub did not return a valid editing session.");
  }

  editorSession = {
    branch: result.branch,
    baseSha: result.baseSha,
  };

  return result;
}

// Ask the AI to edit the website files on the working branch.
async function requestEditorChanges(prompt) {
  const response = await fetch("/api/editor/edit", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      branch: editorSession.branch,
      prompt,
    }),
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(
      result.error || `AI editing failed (${response.status}).`
    );
  }

  if (result.status !== "EDIT_COMMITTED") {
    throw new Error(
      result.error || "The AI did not confirm that changes were committed."
    );
  }

  return result;
}

// Convert the Git branch name to the Cloudflare Pages preview alias.
function getEditorPreviewUrl(branch) {
  const branchAlias = branch
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return `https://${branchAlias}.dthrobbing-bar-905.pages.dev`;
}

function showEditorPreview(branch, diagnostics) {
  if (!editorPreview) return;

  const previewUrl = getEditorPreviewUrl(branch);
  const heading = document.createElement("strong");
  heading.textContent = "Website preview";

  const message = document.createElement("p");
  message.style.margin = "8px 0";
  message.textContent =
    "Cloudflare Pages builds this preview from your working branch. The first deployment may take a few minutes. If it is not ready yet, wait briefly and refresh the preview.";

  const link = document.createElement("a");
  link.href = `${previewUrl}/?preview=${Date.now()}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Open website preview";
  link.style.fontWeight = "600";

  editorPreview.replaceChildren(heading, message, link);

  if (diagnostics) {
    const timing = document.createElement("p");
    timing.style.margin = "10px 0 0";
    timing.style.fontSize = "0.9em";
    const seconds = (value) => `${(value / 1000).toFixed(1)}s`;
    timing.textContent =
      `Performance: GitHub read ${seconds(diagnostics.githubReadMs || 0)} · ` +
      `AI ${seconds(diagnostics.aiMs || 0)} · ` +
      `GitHub save ${seconds(diagnostics.githubCommitMs || 0)} · ` +
      `Total ${seconds(diagnostics.totalMs || 0)}`;
    editorPreview.appendChild(timing);
  }

  editorPreview.style.display = "block";
}

// Main editor action: create a branch if needed, then apply changes.
async function applyEditorChanges() {
  const prompt = editorPrompt.value.trim();

  if (!prompt || isEditing) {
    return;
  }

  isEditing = true;
  editorSubmit.disabled = true;
  editorSubmit.textContent = "Working...";

  try {
    // Create a working branch on the first request.
    if (!editorSession) {
      editorStatus.textContent =
        "Step 1 of 2: Creating your private working branch...\n\n" +
        "Your live website will not be changed.";

      await createEditorSession(prompt);
    }

    // Apply the requested changes to that branch.
    editorStatus.textContent =
      "Step 2 of 2: AI is inspecting your website files and preparing changes...\n\n" +
      "Working branch: " + editorSession.branch +
      "\n\nThis may take a little while. Please keep this page open.";

    const result = await requestEditorChanges(prompt);

    const changedFiles = Array.isArray(result.changedFiles)
      ? result.changedFiles
      : [];

    const fileList = changedFiles.length
      ? changedFiles.map((file) => "• " + file).join("\n")
      : "No file list was returned.";

    editorStatus.textContent =
      "Changes committed successfully to your working branch.\n\n" +
      "AI summary:\n" +
      (result.summary || "The AI has completed the requested changes.") +
      "\n\nFiles changed:\n" +
      fileList +
      "\n\nWorking branch:\n" +
      editorSession.branch +
      "\n\nYour live website has NOT been changed.";

    showEditorPreview(editorSession.branch, result.diagnostics);
    editorSubmit.textContent = "Apply another change";

  } catch (error) {
    console.error("Website editor error:", error);

    editorStatus.textContent =
      "The editing request could not be completed.\n\n" +
      error.message +
      "\n\nYour live website has not been changed.";

    editorSubmit.textContent = "Try again";

  } finally {
    isEditing = false;
    editorSubmit.disabled = !editorPrompt.value.trim();
  }
}

// Auto-resize chat textarea as the user types.
userInput.addEventListener("input", function () {
  this.style.height = "auto";
  this.style.height = `${this.scrollHeight}px`;
});

// Send on Enter; Shift+Enter inserts a new line.
userInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});

sendButton.addEventListener("click", sendMessage);

async function sendMessage() {
  const message = userInput.value.trim();

  if (!message || isProcessing) {
    return;
  }

  isProcessing = true;
  userInput.disabled = true;
  sendButton.disabled = true;

  addMessageToChat("user", message);

  userInput.value = "";
  userInput.style.height = "auto";

  typingIndicator.classList.add("visible");

  chatHistory.push({
    role: "user",
    content: message,
  });

  const assistantMessageEl = document.createElement("div");
  assistantMessageEl.className = "message assistant-message";

  const assistantTextEl = document.createElement("p");
  assistantMessageEl.appendChild(assistantTextEl);

  chatMessages.appendChild(assistantMessageEl);
  scrollChatToBottom();

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: chatHistory,
      }),
    });

    if (!response.ok) {
      throw new Error(`Chat request failed (${response.status})`);
    }

    if (!response.body) {
      throw new Error("The response stream was empty.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    let buffer = "";
    let responseText = "";
    let finished = false;

    const appendContent = (data) => {
      if (data === "[DONE]") {
        finished = true;
        return;
      }

      try {
        const jsonData = JSON.parse(data);
        let content = "";

        if (typeof jsonData.response === "string") {
          content = jsonData.response;
        } else if (
          typeof jsonData.choices?.[0]?.delta?.content === "string"
        ) {
          content = jsonData.choices[0].delta.content;
        }

        if (content) {
          responseText += content;
          assistantTextEl.textContent = responseText;
          scrollChatToBottom();
        }
      } catch (error) {
        console.error("Could not parse chat stream event:", error);
      }
    };

    while (!finished) {
      const { done, value } = await reader.read();

      if (done) {
        buffer += decoder.decode();

        const parsed = consumeSseEvents(`${buffer}\n\n`);
        parsed.events.forEach(appendContent);

        break;
      }

      buffer += decoder.decode(value, {
        stream: true,
      });

      const parsed = consumeSseEvents(buffer);
      buffer = parsed.buffer;

      parsed.events.forEach(appendContent);
    }

    if (responseText) {
      chatHistory.push({
        role: "assistant",
        content: responseText,
      });
    } else {
      assistantMessageEl.remove();
    }
  } catch (error) {
    console.error("Chat error:", error);

    assistantMessageEl.remove();

    addMessageToChat(
      "assistant",
      "Sorry, there was an error processing your request. Please try again."
    );
  } finally {
    typingIndicator.classList.remove("visible");

    isProcessing = false;
    userInput.disabled = false;
    sendButton.disabled = false;

    userInput.focus();
  }
}

function addMessageToChat(role, content) {
  const messageEl = document.createElement("div");
  messageEl.className = `message ${role}-message`;

  const paragraph = document.createElement("p");
  paragraph.textContent = content;

  messageEl.appendChild(paragraph);
  chatMessages.appendChild(messageEl);

  scrollChatToBottom();
}

function scrollChatToBottom() {
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function consumeSseEvents(inputBuffer) {
  let buffer = inputBuffer.replace(/\r/g, "");
  const events = [];
  let eventEndIndex;

  while ((eventEndIndex = buffer.indexOf("\n\n")) !== -1) {
    const rawEvent = buffer.slice(0, eventEndIndex);
    buffer = buffer.slice(eventEndIndex + 2);

    const dataLines = rawEvent
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());

    if (dataLines.length) {
      events.push(dataLines.join("\n"));
    }
  }

  return {
    events,
    buffer,
  };
}
