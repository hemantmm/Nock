"use client";

import { useState } from "react";
import { Braces, Inbox, List, ShieldAlert, ShieldCheck } from "lucide-react";
import { SiGithub, SiRazorpay, SiShopify, SiSlack, SiStripe } from "react-icons/si";
import { CopyButton } from "@/components/copy-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { highlightJson } from "@/lib/json-view";

const deliveries = [
  {
    provider: "Stripe", icon: SiStripe, color: "text-[#635bff]", age: "Just now",
    event: "payment_intent.succeeded", header: "Stripe-Signature",
    body: {
      id: "evt_1Ox7VZ2eZvKYlo2C",
      object: "event",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_3Ox7VZ2eZvKYlo2C",
          amount: 4900,
          currency: "usd",
          status: "succeeded",
        },
      },
    },
  },
  {
    provider: "GitHub", icon: SiGithub, color: "text-[#151b23]", age: "12s ago",
    event: "push", header: "X-Hub-Signature-256",
    body: {
      ref: "refs/heads/main",
      repository: { name: "storefront", private: true },
      pusher: { name: "alex" },
      head_commit: { message: "Update checkout" },
    },
  },
  {
    provider: "Shopify", icon: SiShopify, color: "text-[#80b53b]", age: "34s ago",
    event: "orders/create", header: "X-Shopify-Hmac-Sha256",
    body: {
      id: 438219, name: "#1024", currency: "USD", total_price: "49.00",
      financial_status: "paid",
    },
  },
  {
    provider: "Slack", icon: SiSlack, color: "text-[#67246c]", age: "1m ago",
    event: "message.channels", header: "X-Slack-Signature",
    failure: "The request timestamp is 18 minutes old, outside the five-minute tolerance.",
    body: {
      type: "event_callback", team_id: "T06HH32",
      event: { type: "message", channel: "C0246", text: "Deployment complete" },
    },
  },
  {
    provider: "Razorpay", icon: SiRazorpay, color: "text-[#1f51ca]", age: "2m ago",
    event: "payment.captured", header: "X-Razorpay-Signature",
    body: {
      entity: "event", event: "payment.captured",
      payload: { payment: { entity: { amount: 25000, currency: "INR", status: "captured" } } },
    },
  },
];

export function InspectorPreview() {
  const [selected, setSelected] = useState(deliveries[0]);
  const tabs = [
    { key: "body", title: "Body", Icon: Braces },
    { key: "headers", title: "Headers", Icon: List },
    { key: "signature", title: "Signature", Icon: ShieldCheck },
  ];
  const body = JSON.stringify(selected.body, null, 2);
  const SignatureIcon = selected.failure ? ShieldAlert : ShieldCheck;
  const signature = selected.failure ? "Invalid signature" : "Signature verified";

  return (
    <section
      aria-label="Interactive webhook demo"
      className="demo-frame mx-auto mt-12 max-w-[1040px] rounded-[22px] p-1.5 text-left sm:mt-14 sm:p-2.5"
    >
      <div className="grid overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-sm md:grid-cols-[34%_minmax(0,1fr)]">
        <div className="min-w-0 border-b md:border-r md:border-b-0">
          <div className="flex h-14 items-center justify-between border-b px-4 sm:h-16 sm:px-5">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
              <Inbox className="size-4.5" /> Requests
            </h2>
            <span className="flex items-center gap-2 text-xs font-medium text-good">
              <span className="size-1.5 rounded-full bg-emerald-500 ring-4 ring-emerald-50" /> Live demo
            </span>
          </div>
          <div className="flex justify-around gap-1 p-2 md:grid md:justify-stretch">
            {deliveries.map((item) => (
              <button
                key={item.provider}
                aria-pressed={item === selected}
                aria-label={`${item.provider} ${item.event}`}
                onClick={() => setSelected(item)}
                className="flex min-w-0 items-center gap-3 rounded-lg border border-transparent p-2.5 text-left hover:bg-muted aria-pressed:border-blue-200 aria-pressed:bg-blue-50 md:py-3"
              >
                <item.icon aria-hidden className={`size-6 shrink-0 ${item.color}`} />
                <span className="hidden min-w-0 flex-1 md:block">
                  <span className="flex items-center justify-between gap-1">
                    <span className="text-sm font-semibold">{item.provider}</span>
                    <span className="text-[11px] text-muted-foreground">{item.age}</span>
                  </span>
                  <span className="mt-1 block truncate font-mono text-[11px] text-muted-foreground lg:text-xs">{item.event}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="min-w-0">
          <div className="flex min-h-14 flex-wrap items-center gap-2 border-b px-3 py-3 sm:min-h-16 sm:gap-3 sm:px-6">
            <span className="rounded-md bg-secondary px-2 py-1 font-mono text-xs font-semibold text-primary">POST</span>
            <code className="text-xs font-medium sm:text-sm">/webhooks/{selected.provider.toLowerCase()}</code>
            <span className="rounded-md bg-emerald-50 px-2 py-1 font-mono text-xs font-medium text-good">200 OK</span>
            <span className={`flex items-center gap-1.5 text-xs font-medium sm:ml-auto ${selected.failure ? "text-destructive" : "text-good"}`}>
              <SignatureIcon className="size-4" /> {signature}
            </span>
          </div>
          <Tabs defaultValue="body" className="gap-0">
            <TabsList variant="line" aria-label="Request details" className="w-full justify-start gap-4 border-b px-3 py-0 group-data-horizontal/tabs:h-12 sm:gap-6 sm:px-6">
              {tabs.map(
                ({ key, title, Icon }) => (
                  <TabsTrigger
                    key={key} value={key}
                    className="flex-none px-0 text-xs after:bg-primary data-active:text-primary group-data-horizontal/tabs:after:bottom-[-2px] sm:text-sm"
                  >
                    <Icon className="hidden size-4 sm:block" /> {title}
                  </TabsTrigger>
                ),
              )}
            </TabsList>
            <TabsContent value="body" className="relative min-h-80 bg-slate-50/60">
              <CopyButton value={body} className="absolute top-3 right-4" />
              <pre className="overflow-auto py-4 pr-4 font-mono text-xs leading-6 text-slate-600 max-sm:break-all max-sm:whitespace-pre-wrap sm:text-[13px] sm:leading-6">
                {highlightJson(body).split("\n").map((line, index) => (
                  <span key={index} className="block">
                    <span aria-hidden className="mr-4 inline-block w-8 text-right text-slate-400 select-none sm:mr-6 sm:w-11">{index + 1}</span>
                    <span dangerouslySetInnerHTML={{ __html: line }} />
                  </span>
                ))}
              </pre>
            </TabsContent>
            <TabsContent value="headers" className="min-h-80 p-4 sm:p-6">
              <dl className="divide-y font-mono text-xs">
                {Object.entries({
                  "Content-Type": "application/json",
                  "Content-Length": new TextEncoder().encode(body).length,
                  [selected.header]: "••••••••",
                }).map(([key, value]) => (
                  <div key={key} className="flex flex-wrap justify-between gap-2 py-3">
                    <dt className="text-muted-foreground">{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </TabsContent>
            <TabsContent value="signature" className="min-h-80 p-4 sm:p-6">
              <h3 className="flex items-center gap-2 font-semibold">
                <SignatureIcon className={`size-5 ${selected.failure ? "text-destructive" : "text-good"}`} />
                {signature}
              </h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">
                {selected.failure ?? `The ${selected.header} header matches the signature computed from the raw request body and the ${selected.provider} signing secret.`}
              </p>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </section>
  );
}
