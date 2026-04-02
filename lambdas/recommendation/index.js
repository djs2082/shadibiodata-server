const {
  BedrockRuntimeClient,
  InvokeModelCommand,
} = require('@aws-sdk/client-bedrock-runtime');

const client = new BedrockRuntimeClient({
  region: process.env.AWS_REGION,
});

exports.handler = async (event) => {
  try {
    console.log('EVENT:', event);

    let body = {};
    try {
      body = JSON.parse(event.body || '{}');
    } catch (e) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: 'Invalid JSON' }),
      };
    }

    const input = `
Full Name: ${body.full_name || ''}
Gotra: ${body.gotra || ''}
Caste: ${body.caste || ''}
`;

    const prompt = `
You are a strict classification system.

Classify into ONLY:
Hindu, Muslim, Buddhist, Christian

Rules:
- Use strong indicators only
- If unsure → Unknown
- Output ONLY JSON

Format:
{ "religion": "Hindu" }

Biodata:
${input}
`;

    const command = new InvokeModelCommand({
      modelId: process.env.MODEL_ID,
      contentType: 'application/json',
      accept: 'application/json',
      body: JSON.stringify({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 50,
        temperature: 0,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      }),
    });

    const response = await client.send(command);

    const raw = Buffer.from(response.body).toString('utf-8');
    const parsed = JSON.parse(raw);

    const textOutput = parsed.content?.[0]?.text || '';

    let finalResult;

    try {
      finalResult = JSON.parse(textOutput);
    } catch {
      finalResult = { religion: 'Unknown' };
    }

    return {
      statusCode: 200,
      body: JSON.stringify(finalResult),
    };
  } catch (err) {
    console.error('ERROR:', err);

    return {
      statusCode: 500,
      body: JSON.stringify({ error: err.message }),
    };
  }
};
