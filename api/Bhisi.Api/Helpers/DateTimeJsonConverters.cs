using System;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Bhisi.Api.Helpers
{
    public class SafeNullableDateTimeConverter : JsonConverter<DateTime?>
    {
        public override DateTime? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType == JsonTokenType.Null)
            {
                return null;
            }

            if (reader.TokenType == JsonTokenType.String)
            {
                var stringValue = reader.GetString();
                if (string.IsNullOrWhiteSpace(stringValue))
                {
                    return null;
                }

                if (DateTime.TryParse(stringValue, CultureInfo.InvariantCulture, DateTimeStyles.None, out DateTime dt) ||
                    DateTime.TryParse(stringValue, out dt))
                {
                    return dt;
                }
            }

            return null;
        }

        public override void Write(Utf8JsonWriter writer, DateTime? value, JsonSerializerOptions options)
        {
            if (value.HasValue)
            {
                writer.WriteStringValue(value.Value.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture));
            }
            else
            {
                writer.WriteNullValue();
            }
        }
    }

    public class SafeDateTimeConverter : JsonConverter<DateTime>
    {
        public override DateTime Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType == JsonTokenType.String)
            {
                var stringValue = reader.GetString();
                if (string.IsNullOrWhiteSpace(stringValue))
                {
                    return default;
                }

                if (DateTime.TryParse(stringValue, CultureInfo.InvariantCulture, DateTimeStyles.None, out DateTime dt) ||
                    DateTime.TryParse(stringValue, out dt))
                {
                    return dt;
                }
            }

            if (reader.TokenType == JsonTokenType.Null)
            {
                return default;
            }

            try
            {
                return reader.GetDateTime();
            }
            catch
            {
                return default;
            }
        }

        public override void Write(Utf8JsonWriter writer, DateTime value, JsonSerializerOptions options)
        {
            writer.WriteStringValue(value.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture));
        }
    }

    public class SafeInt32Converter : JsonConverter<int>
    {
        public override int Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType == JsonTokenType.Null)
            {
                return 0;
            }

            if (reader.TokenType == JsonTokenType.Number)
            {
                if (reader.TryGetInt32(out int intVal))
                {
                    return intVal;
                }
                if (reader.TryGetDecimal(out decimal decVal))
                {
                    return (int)Math.Round(decVal, MidpointRounding.AwayFromZero);
                }
            }

            if (reader.TokenType == JsonTokenType.String)
            {
                var str = reader.GetString();
                if (string.IsNullOrWhiteSpace(str))
                {
                    return 0;
                }
                if (int.TryParse(str.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out int parsedInt))
                {
                    return parsedInt;
                }
                if (decimal.TryParse(str.Trim(), NumberStyles.Any, CultureInfo.InvariantCulture, out decimal parsedDec))
                {
                    return (int)Math.Round(parsedDec, MidpointRounding.AwayFromZero);
                }
            }

            throw new JsonException($"Unable to convert JSON token {reader.TokenType} to Int32.");
        }

        public override void Write(Utf8JsonWriter writer, int value, JsonSerializerOptions options)
        {
            writer.WriteNumberValue(value);
        }
    }

    public class SafeDecimalConverter : JsonConverter<decimal>
    {
        public override decimal Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType == JsonTokenType.Null)
            {
                return 0m;
            }

            if (reader.TokenType == JsonTokenType.Number)
            {
                return reader.GetDecimal();
            }

            if (reader.TokenType == JsonTokenType.String)
            {
                var str = reader.GetString();
                if (string.IsNullOrWhiteSpace(str))
                {
                    return 0m;
                }
                if (decimal.TryParse(str.Trim(), NumberStyles.Any, CultureInfo.InvariantCulture, out decimal parsed))
                {
                    return parsed;
                }
            }

            throw new JsonException($"Unable to convert JSON token {reader.TokenType} to Decimal.");
        }

        public override void Write(Utf8JsonWriter writer, decimal value, JsonSerializerOptions options)
        {
            writer.WriteNumberValue(value);
        }
    }
}
