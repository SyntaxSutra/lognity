# 60-second demo

| Time | Show | Say |
|---|---|---|
| 0–8 s | Home | "This service pays refunds. If it crashes at the wrong moment, a customer could be paid twice." |
| 8–15 s | Crash Laboratory, choose **After the payment** | "This is the worst moment. The money has moved, but nobody has written that down." |
| 15–28 s | **Run experiment** | "The engine really dies here. It restarts, reads its log, and finds one payment it is not sure about." |
| 28–35 s | The result | "It asks the provider instead of paying again. The provider's own ledger shows one payment." |
| 35–45 s | Same key twice, **Send 10 at the same time** | "Ten equal requests at once. One refund, one payment." |
| 45–55 s | Crash test result | "I killed it 10,000 times at random moments. 22,845 jobs, none done twice." |
| 55–60 s | README | "One command runs it." |
