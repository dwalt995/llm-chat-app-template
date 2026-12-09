
/**
 * Walter & Co AI Workspace frontend.
 *
 * Existing AI chat remains connected to /api/chat.
 * Website Editor can now create isolated GitHub working sessions.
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
let isCreatingSession = false;
let editorSession = null;

// Create a status area for editor feedback.
let editorStatus = null;

if (editorPrompt && editorSubmit) {
  editorStatus = document.createElement("div");
  editorStatus.id = "editor-status";
  editorStatus.setAttribute("role", "status");
  editorStatus.setAttribute("aria-live", "polite");
  editorStatus.style.marginTop = "12px";
  editorStatus.style.whiteSpace = "pre-wrap";

  editorSubmit.insertAdjacentElement("afterend", editorStatus);

  // Enable the button only when a request has been entered.
  editorSubmit.disabled = true;
  editorSubmit.textContent = "Start editing session";

  editorPrompt.addEventListener("input", () => {
    if (editorSession) {
      editorSession = null;
      editorStatus.textContent =
        "Your request has changed. Start a new editing session to work on it.";
    }

    editorSubmit.disabled =
      !editorPrompt.value.trim() || isCreatingSession;
  });

  editorSubmit.addEventListener("click", createEditorSession);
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
async function createEditorSession() {
  const prompt = editorPrompt.value.trim();

  if (!prompt || isCreatingSession) {
    return;
  }

  isCreatingSession = true;
  editorSubmit.disabled = true;
  editorSubmit.textContent = "Creating session...";

  editorStatus.textContent =
    "Connecting to GitHub and creating your private working branch...";

  try {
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
      prompt,
    };

    editorStatus.textContent =
      "Working session created successfully.\n\n" +
      "Branch: " + result.branch +
      "\n\nYour live website has not been changed.";

    editorSubmit.textContent = "Session created";
  } catch (error) {
    console.error("Editor session error:", error);

    editorStatus.textContent =
      "Could not create your editing session.\n\n" +
      error.message;

    editorSubmit.textContent = "Try again";
  } finally {
    isCreatingSession = false;

    if (!editorSession) {
      editorSubmit.disabled = !editorPrompt.value.trim();
    }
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
