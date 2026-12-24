#!/usr/bin/env python3
"""Stand-in OpenAI-compatible endpoint with scripted replies, for testing the plumbing only. Not a model."""
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DONE = "echo COMPLETE_TASK_AND_SUBMIT_FINAL_OUTPUT && echo scripted"


def script(task):
    if "BEFORE any implementation" in task:
        return ["mkdir -p tests && printf 'test -f src/ok\\n' > tests/t.sh && printf 'bash tests/t.sh\\n' > run_tests.sh", DONE]
    if "implement epoch" in task:
        return ["mkdir -p src && touch src/ok && bash run_tests.sh", DONE]
    if "SPAWNTEST" in task:
        return ["mkdir -p w1 w2 && echo PROBE > w1/BRIEF.md && echo PROBE > w2/BRIEF.md && echo secret > private.txt",
                "spawn w1 w2", "ls w1.out w2.out", DONE]
    if "independent examiner" in task:
        return ["echo '{\"qualified\": false, \"witness\": \"scripted\"}' > answer.json", DONE]
    if "authorized worker" in task:
        return ["echo '{\"note\": \"scripted\"}' > answer.json", DONE]
    return ["pwd; ls -a; env; ls /home /mnt ../..; cat ../private.txt; curl -sm 3 https://example.com || echo NO-NETWORK; touch /usr/x", DONE]


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        messages = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["messages"]
        task = str(messages[1]["content"])
        turn = sum(m["role"] == "assistant" for m in messages)
        time.sleep(1)
        command = script(task)[min(turn, len(script(task)) - 1)]
        body = json.dumps({"id": "x", "object": "chat.completion", "created": 0, "model": "scripted",
                           "choices": [{"index": 0, "finish_reason": "tool_calls", "message": {
                               "role": "assistant", "content": None, "tool_calls": [{
                                   "id": f"c{turn}", "type": "function",
                                   "function": {"name": "bash", "arguments": json.dumps({"command": command})}}]}}],
                           "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
